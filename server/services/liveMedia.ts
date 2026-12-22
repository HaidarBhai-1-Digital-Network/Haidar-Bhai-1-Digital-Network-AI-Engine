import { AccessToken } from 'livekit-server-sdk';
import type { LiveMediaProvider } from '../types.ts';

export interface LiveKitCredentials {
  configured: boolean;
  url: string;
  apiKey: string;
  apiSecret: string;
}

interface LiveKitHealthCache {
  fingerprint: string;
  healthy: boolean;
  checkedAt: number;
}

let livekitHealthCache: LiveKitHealthCache | null = null;
let livekitHealthPromise: Promise<boolean> | null = null;

export function getLiveKitCredentials(): LiveKitCredentials {
  const url = (process.env.LIVEKIT_URL || '').trim();
  const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
  return {
    configured: Boolean(url && apiKey && apiSecret),
    url,
    apiKey,
    apiSecret,
  };
}

export async function verifyLiveKitCredentialsLive(): Promise<boolean> {
  const creds = getLiveKitCredentials();
  if (!creds.configured) {
    livekitHealthCache = null;
    return false;
  }

  const fingerprint = `${creds.url}|${creds.apiKey}|${creds.apiSecret.length}`;
  const now = Date.now();
  if (livekitHealthCache && livekitHealthCache.fingerprint === fingerprint) {
    const ttlMs = livekitHealthCache.healthy ? 5 * 60 * 1000 : 60 * 1000;
    if (now - livekitHealthCache.checkedAt < ttlMs) {
      return livekitHealthCache.healthy;
    }
  }

  if (livekitHealthPromise) {
    return livekitHealthPromise;
  }

  livekitHealthPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const probe = new AccessToken(creds.apiKey, creds.apiSecret, {
        identity: 'health-probe',
        name: 'Probe',
        ttl: '1m',
      });
      probe.addGrant({ roomJoin: true, room: 'hb1-health-probe' });
      const jwt = await probe.toJwt();
      const validateUrl = `${creds.url
        .replace(/^wss:/i, 'https:')
        .replace(/^ws:/i, 'http:')
        .replace(/\/$/, '')}/rtc/validate?access_token=${encodeURIComponent(
        jwt
      )}&protocol=15&sdk=js&version=2.24.1`;
      const res = await fetch(validateUrl, { signal: controller.signal });
      const healthy = res.ok;
      livekitHealthCache = { fingerprint, healthy, checkedAt: Date.now() };
      return healthy;
    } catch {
      livekitHealthCache = { fingerprint, healthy: false, checkedAt: Date.now() };
      return false;
    } finally {
      clearTimeout(timer);
      livekitHealthPromise = null;
    }
  })();

  return livekitHealthPromise;
}

export function isLiveKitCachedHealthy(): boolean {
  const creds = getLiveKitCredentials();
  if (!creds.configured) return false;
  const fingerprint = `${creds.url}|${creds.apiKey}|${creds.apiSecret.length}`;
  if (livekitHealthCache && livekitHealthCache.fingerprint === fingerprint) {
    return livekitHealthCache.healthy;
  }
  return true;
}

export function resolveActiveMediaProvider(preferred?: LiveMediaProvider): LiveMediaProvider {
  const creds = getLiveKitCredentials();
  if (creds.configured && preferred !== 'webrtc' && isLiveKitCachedHealthy()) {
    return 'livekit';
  }
  return 'webrtc';
}

export function getIceServersConfig(): Array<{ urls: string[] }> {
  return [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302',
      ],
    },
  ];
}

export async function mintLiveKitParticipantToken(params: {
  roomName: string;
  identity: string;
  displayName: string;
  role: 'student' | 'officer' | 'admin_monitor' | 'viewer_monitor';
}): Promise<{
  provider: LiveMediaProvider;
  livekitUrl: string | null;
  token: string | null;
  iceServers: Array<{ urls: string[] }>;
}> {
  const creds = getLiveKitCredentials();
  if (!creds.configured || !(await verifyLiveKitCredentialsLive())) {
    return {
      provider: 'webrtc',
      livekitUrl: null,
      token: null,
      iceServers: getIceServersConfig(),
    };
  }

  const isMonitor = params.role === 'admin_monitor' || params.role === 'viewer_monitor';
  const at = new AccessToken(creds.apiKey, creds.apiSecret, {
    identity: params.identity,
    name: params.displayName,
    ttl: '45m',
    metadata: JSON.stringify({ role: params.role }),
  });

  at.addGrant({
    roomJoin: true,
    room: params.roomName,
    canPublish: !isMonitor,
    canSubscribe: true,
    canPublishData: !isMonitor,
    hidden: isMonitor,
  });

  const token = await at.toJwt();
  return {
    provider: 'livekit',
    livekitUrl: creds.url,
    token,
    iceServers: getIceServersConfig(),
  };
}
