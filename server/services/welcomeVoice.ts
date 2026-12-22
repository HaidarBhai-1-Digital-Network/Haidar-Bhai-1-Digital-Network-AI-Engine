import { Modality, type LiveServerMessage } from '@google/genai';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createGeminiServerClient } from '../ai/provider.ts';
import { storage } from '../db.ts';

export const VOICE_WELCOME_TEXT_BN =
  'হায়দার ভাই ওয়ান ডিজিটাল নেটওয়ার্কে আপনাকে স্বাগত। সম্মানিত শিক্ষার্থী, বলুন আপনাকে কীভাবে সাহায্য করতে পারি।';

const VOICE_WELCOME_TTS_INPUT_BN =
  'হায়দার ভাইওয়ান ডিজিটাল নেটওয়ার্কে আপনাকে স্বাগত। সম্মানিত শিক্ষার্থী, বলুন আপনাকে কীভাবে সাহায্য করতে পারি।';

const CACHE_FILE_PATH = path.resolve(process.cwd(), 'data', 'welcome-bn-v7.wav');

let cachedWelcomeWav: Buffer | null = null;
let cachedWelcomeEtag: string | null = null;
let inFlightGeneration: Promise<Buffer> | null = null;

function isValidWavBuffer(buf: Buffer | null | undefined): boolean {
  return Boolean(buf && buf.length > 44 && buf.subarray(0, 4).toString('ascii') === 'RIFF');
}

function wrapPcm16MonoToWav(pcmBuffer: Buffer, sampleRate = 24000): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmBuffer.length, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function collapseOpeningBrandPause(wavBuffer: Buffer): Buffer {
  if (!isValidWavBuffer(wavBuffer)) return wavBuffer;
  const sampleRate = wavBuffer.readUInt32LE(24) || 24000;
  const bitsPerSample = wavBuffer.readUInt16LE(34) || 16;
  const numChannels = wavBuffer.readUInt16LE(22) || 1;
  if (bitsPerSample !== 16 || numChannels !== 1) return wavBuffer;

  const pcm = wavBuffer.subarray(44);
  const totalSamples = Math.floor(pcm.length / 2);
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, totalSamples);

  // Only inspect the opening 2.2 seconds (after speech starts) so the natural pause
  // between sentence 1 ("...স্বাগত।") and sentence 2 ("সম্মানিত শিক্ষার্থী...") is preserved.
  const winSamples = Math.floor(sampleRate * 0.02); // 20ms window
  const inspectLimit = Math.min(totalSamples, Math.floor(sampleRate * 2.2));

  let speechStarted = false;
  let silentRunStart = -1;
  const keepSilentSamples = Math.floor(sampleRate * 0.04); // Keep max 40ms micro-gap
  const minCollapseGap = Math.floor(sampleRate * 0.14); // Collapse any gap >= 140ms

  const keptChunks: Int16Array[] = [];
  let cursor = 0;

  for (let i = 0; i < inspectLimit; i += winSamples) {
    const end = Math.min(inspectLimit, i + winSamples);
    let sum = 0;
    for (let j = i; j < end; j++) sum += samples[j] * samples[j];
    const rms = Math.sqrt(sum / Math.max(1, end - i));

    if (rms >= 300) {
      if (!speechStarted) {
        speechStarted = true;
      } else if (silentRunStart !== -1) {
        const gapLen = i - silentRunStart;
        if (gapLen >= minCollapseGap) {
          keptChunks.push(samples.subarray(cursor, silentRunStart + keepSilentSamples));
          cursor = i;
        }
      }
      silentRunStart = -1;
    } else if (speechStarted && silentRunStart === -1) {
      silentRunStart = i;
    }
  }

  if (keptChunks.length === 0) {
    return wavBuffer;
  }

  keptChunks.push(samples.subarray(cursor));
  const mergedLen = keptChunks.reduce((acc, c) => acc + c.length, 0);
  const outPcm = Buffer.alloc(mergedLen * 2);
  let byteOffset = 0;
  for (const chunk of keptChunks) {
    const chunkBuf = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    chunkBuf.copy(outPcm, byteOffset);
    byteOffset += chunkBuf.length;
  }
  return wrapPcm16MonoToWav(outPcm, sampleRate);
}

function trimSilenceEdges(wavBuffer: Buffer): Buffer {
  if (!isValidWavBuffer(wavBuffer)) return wavBuffer;
  const sampleRate = wavBuffer.readUInt32LE(24) || 24000;
  const bitsPerSample = wavBuffer.readUInt16LE(34) || 16;
  const numChannels = wavBuffer.readUInt16LE(22) || 1;
  if (bitsPerSample !== 16 || numChannels !== 1) return wavBuffer;

  const pcm = wavBuffer.subarray(44);
  const totalSamples = Math.floor(pcm.length / 2);
  if (totalSamples < sampleRate * 0.2) return wavBuffer;

  let firstNonSilent = -1;
  let lastNonSilent = -1;
  for (let i = 0; i < totalSamples; i++) {
    const absVal = Math.abs(pcm.readInt16LE(i * 2));
    if (absVal > 280) {
      if (firstNonSilent === -1) firstNonSilent = i;
      lastNonSilent = i;
    }
  }

  if (firstNonSilent === -1 || lastNonSilent <= firstNonSilent) return wavBuffer;

  const leadPad = Math.floor(sampleRate * 0.005); // 5ms lead-in for zero dead air on click
  const tailPad = Math.floor(sampleRate * 0.02); // 20ms tail-out
  const startSample = Math.max(0, firstNonSilent - leadPad);
  const endSample = Math.min(totalSamples, lastNonSilent + tailPad);

  if (startSample === 0 && endSample === totalSamples) {
    return wavBuffer;
  }

  const trimmedPcm = pcm.subarray(startSample * 2, endSample * 2);
  return wrapPcm16MonoToWav(trimmedPcm, sampleRate);
}

function setWelcomeCache(wavBuffer: Buffer): Buffer {
  cachedWelcomeWav = wavBuffer;
  cachedWelcomeEtag = `"${crypto.createHash('sha1').update(wavBuffer).digest('hex').slice(0, 16)}"`;
  return wavBuffer;
}

async function generateWithUnaryTts(): Promise<Buffer> {
  const ai = createGeminiServerClient({ apiVersion: 'v1beta' });
  const response = await ai.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: VOICE_WELCOME_TTS_INPUT_BN,
            speechMetadata: {
              style:
                'Warm, welcoming, soft, sweet, clear, natural Bangladeshi Bengali pronunciation for a student support assistant; say "হায়দার ভাইওয়ান ডিজিটাল নেটওয়ার্কে আপনাকে স্বাগত" smoothly in one continuous connected phrase with zero pause after "হায়দার ভাই"',
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Zephyr' },
        },
      },
    },
  });

  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const inline = parts.find((p) => p.inlineData?.data)?.inlineData;
  const base64Audio = inline?.data;
  if (!base64Audio) {
    throw new Error('Gemini TTS did not return welcome audio data.');
  }

  const rawBuf = Buffer.from(base64Audio, 'base64');
  if (isValidWavBuffer(rawBuf)) {
    return trimSilenceEdges(collapseOpeningBrandPause(rawBuf));
  }
  if (rawBuf.length > 100 && (!inline?.mimeType || inline.mimeType.includes('pcm') || inline.mimeType.includes('l16') || inline.mimeType.includes('L16'))) {
    return trimSilenceEdges(collapseOpeningBrandPause(wrapPcm16MonoToWav(rawBuf, 24000)));
  }
  throw new Error(`Generated welcome audio has unexpected format (${inline?.mimeType || 'unknown'}).`);
}

async function generateWithGeminiLive(): Promise<Buffer> {
  const ai = createGeminiServerClient({ apiVersion: 'v1beta' });
  const pcmChunks: Buffer[] = [];

  return new Promise<Buffer>((resolve, reject) => {
    let settled = false;
    let sessionRef: Awaited<ReturnType<typeof ai.live.connect>> | null = null;

    const finishError = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sessionRef?.close();
      } catch {
        // Ignore
      }
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const finishSuccess = () => {
      if (settled) return;
      const pcm = Buffer.concat(pcmChunks);
      if (pcm.length < 1600) {
        finishError(new Error('Gemini Live returned insufficient audio for welcome greeting.'));
        return;
      }
      settled = true;
      clearTimeout(timer);
      try {
        sessionRef?.close();
      } catch {
        // Ignore
      }
      resolve(trimSilenceEdges(collapseOpeningBrandPause(wrapPcm16MonoToWav(pcm, 24000))));
    };

    const timer = setTimeout(() => {
      if (pcmChunks.length > 0) {
        finishSuccess();
      } else {
        finishError(new Error('Timed out waiting for Gemini Live welcome greeting audio.'));
      }
    }, 18000);

    ai.live
      .connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } },
            languageCode: 'bn',
          },
          systemInstruction:
            'You are the warm, friendly human-like voice assistant for Haidar Bhai 1 Digital Network. Speak ONLY the exact Bengali greeting provided by the user in a genuinely natural, soft, sweet, polite Bangladeshi Bengali voice—flowing smoothly like a real human speaker with NO pause between "হায়দার ভাই" and "ওয়ান ডিজিটাল নেটওয়ার্কে". Never add extra words or explanations.',
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (!content) return;
            for (const part of content.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                pcmChunks.push(Buffer.from(part.inlineData.data, 'base64'));
              }
            }
            if (content.turnComplete) {
              finishSuccess();
            }
          },
          onerror: (err: unknown) => {
            finishError(err);
          },
          onclose: () => {
            if (!settled) {
              if (pcmChunks.length > 0) {
                finishSuccess();
              } else {
                finishError(new Error('Gemini Live closed before delivering welcome audio.'));
              }
            }
          },
        },
      })
      .then((session) => {
        if (settled) {
          try {
            session.close();
          } catch {
            // Ignore
          }
          return;
        }
        sessionRef = session;
        session.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `ঠিক এই বাংলা বাক্য দুটি মানুষের মতো একদম নরম, মিষ্টি ও স্বাভাবিক বাংলাদেশি উচ্চারণে একটানা সুন্দরভাবে বলুন—প্রতিষ্ঠানের নাম "হায়দার ভাইওয়ান ডিজিটাল নেটওয়ার্কে" বলার সময় মাঝখানে একদম থামবেন না বা কেটে বলবেন না, এবং কোনো শব্দ বাড়াবেন না বা কমাবেন না:\n${VOICE_WELCOME_TTS_INPUT_BN}`,
                },
              ],
            },
          ],
          turnComplete: true,
        });
      })
      .catch(finishError);
  });
}

export function getWelcomeVoiceEtag(): string | null {
  return cachedWelcomeEtag;
}

export async function getWelcomeVoiceWav(): Promise<Buffer> {
  if (cachedWelcomeWav && isValidWavBuffer(cachedWelcomeWav)) {
    return cachedWelcomeWav;
  }

  if (fs.existsSync(CACHE_FILE_PATH)) {
    try {
      const fromDisk = fs.readFileSync(CACHE_FILE_PATH);
      if (isValidWavBuffer(fromDisk)) {
        const trimmed = trimSilenceEdges(fromDisk);
        if (trimmed.length < fromDisk.length) {
          try {
            fs.writeFileSync(CACHE_FILE_PATH, trimmed);
          } catch {
            // Non-fatal
          }
        }
        return setWelcomeCache(trimmed);
      }
    } catch {
      // Regenerate if unreadable
    }
  }

  if (inFlightGeneration) {
    return inFlightGeneration;
  }

  inFlightGeneration = (async () => {
    try {
      let wavBuffer: Buffer;
      try {
        wavBuffer = await generateWithGeminiLive();
      } catch (liveErr) {
        console.warn(
          '[VoiceWelcome] Gemini Live synthesizer unavailable, falling back to Unary TTS:',
          liveErr instanceof Error ? liveErr.message : String(liveErr)
        );
        wavBuffer = await generateWithUnaryTts();
      }

      setWelcomeCache(wavBuffer);
      try {
        fs.mkdirSync(path.dirname(CACHE_FILE_PATH), { recursive: true });
        fs.writeFileSync(CACHE_FILE_PATH, wavBuffer);
      } catch {
        // Non-fatal if disk cache write fails
      }
      return wavBuffer;
    } finally {
      inFlightGeneration = null;
    }
  })();

  return inFlightGeneration;
}

export function prewarmWelcomeVoiceWav(): void {
  const keySummary = storage.getOperationalKeySummary();
  const hasGemini = keySummary.activeGemini > 0 || keySummary.hasEnvGeminiFallback;
  if (!hasGemini && !fs.existsSync(CACHE_FILE_PATH)) {
    return;
  }
  void getWelcomeVoiceWav().catch((err) => {
    console.warn(
      '[VoiceWelcome] Startup prewarm skipped:',
      err instanceof Error ? err.message : String(err)
    );
  });
}
