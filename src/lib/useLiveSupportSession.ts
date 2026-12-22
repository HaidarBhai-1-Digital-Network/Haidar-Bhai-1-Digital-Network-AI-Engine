import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
} from 'livekit-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, buildLiveSupportWebSocketUrl } from './api';
import type {
  LiveMediaProvider,
  LiveSessionEvent,
  LiveSessionFile,
  LiveSessionMessage,
  LiveSessionParticipant,
  LiveSupportMode,
  LiveSupportSession,
} from '../types';

export interface PeerPresence {
  peerId: string;
  role: 'student' | 'officer' | 'admin_monitor' | 'viewer_monitor';
  displayName: string;
}

export interface RemoteMediaStreamEntry {
  peerId: string;
  role: PeerPresence['role'];
  displayName: string;
  stream: MediaStream;
  isScreen: boolean;
}

interface UseLiveSupportSessionOptions {
  sessionId: string | null;
  open: boolean;
  asRole?: 'officer' | 'monitor';
}

export function useLiveSupportSession({
  sessionId,
  open,
  asRole,
}: UseLiveSupportSessionOptions) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mediaPolicyBlocked, setMediaPolicyBlocked] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [myPeerId, setMyPeerId] = useState<string | null>(null);
  const [viewerRole, setViewerRole] = useState<
    'student' | 'officer' | 'admin_monitor' | 'viewer_monitor'
  >('student');
  const [mediaProvider, setMediaProvider] = useState<LiveMediaProvider>('webrtc');

  const [session, setSession] = useState<LiveSupportSession | null>(null);
  const [participants, setParticipants] = useState<LiveSessionParticipant[]>([]);
  const [connectedPeers, setConnectedPeers] = useState<PeerPresence[]>([]);
  const [livekitRemotePeers, setLivekitRemotePeers] = useState<PeerPresence[]>([]);
  const [messages, setMessages] = useState<LiveSessionMessage[]>([]);
  const [files, setFiles] = useState<LiveSessionFile[]>([]);
  const [events, setEvents] = useState<LiveSessionEvent[]>([]);
  const [studentCallResponse, setStudentCallResponse] = useState<{
    type: 'answered' | 'declined';
    studentName?: string;
    ts: number;
  } | null>(null);

  // Media streams & local state
  const [micEnabled, setMicEnabled] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [screenShareEnabled, setScreenShareEnabled] = useState(false);
  const [mediaBusy, setMediaBusy] = useState<'mic' | 'camera' | 'screen' | null>(null);
  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [localScreenSurface, setLocalScreenSurface] = useState<
    'browser' | 'window' | 'monitor' | null
  >(null);
  const [sameDeviceScreenMirrorRisk, setSameDeviceScreenMirrorRisk] = useState(false);
  const [remoteMediaEntries, setRemoteMediaEntries] = useState<RemoteMediaStreamEntry[]>([]);

  const mediaBusyRef = useRef<'mic' | 'camera' | 'screen' | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  // WebRTC PeerConnections & LiveKit Room refs
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const peerMetaRef = useRef<Map<string, PeerPresence>>(new Map());
  const pendingIceCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const makingOfferRef = useRef<Map<string, boolean>>(new Map());
  const pendingNegotiationRef = useRef<Map<string, boolean>>(new Map());
  const peerOpQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const screenTransceiversRef = useRef<WeakSet<RTCRtpTransceiver>>(new WeakSet());
  const remoteScreenTrackIdsRef = useRef<Map<string, string | null>>(new Map());
  const iceServersRef = useRef<RTCIceServer[]>([
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ]);
  const livekitRoomRef = useRef<Room | null>(null);
  const syncLiveKitLocalStreamsRef = useRef<(() => void) | null>(null);
  const localCamStreamRef = useRef<MediaStream | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const myPeerIdRef = useRef<string | null>(null);
  const tabInstanceIdRef = useRef<string>(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tab-${Math.random().toString(36).slice(2)}-${Date.now()}`
  );
  const remoteMirrorWatchRef = useRef<{ ts: number; surface: string | null } | null>(null);
  const myRoleRef = useRef<PeerPresence['role']>('student');
  const providerRef = useRef<LiveMediaProvider>('webrtc');
  const micEnabledRef = useRef(false);
  const cameraEnabledRef = useRef(false);
  const screenShareEnabledRef = useRef(false);

  const setMicEnabledSync = useCallback((val: boolean) => {
    micEnabledRef.current = val;
    setMicEnabled(val);
  }, []);

  const setCameraEnabledSync = useCallback((val: boolean) => {
    cameraEnabledRef.current = val;
    setCameraEnabled(val);
  }, []);

  const setScreenShareEnabledSync = useCallback((val: boolean) => {
    screenShareEnabledRef.current = val;
    setScreenShareEnabled(val);
  }, []);

  const isMonitor = viewerRole === 'admin_monitor' || viewerRole === 'viewer_monitor';

  const unlockMediaPlayback = useCallback(() => {
    if (livekitRoomRef.current && livekitRoomRef.current.state === ConnectionState.Connected) {
      void livekitRoomRef.current.startAudio().catch(() => {});
    }
  }, []);

  const syncRemoteEntriesFromPc = useCallback((peerId: string, pc: RTCPeerConnection) => {
    const meta = peerMetaRef.current.get(peerId) || {
      peerId,
      role: 'officer' as const,
      displayName: 'Participant',
    };
    const screenTrackId = remoteScreenTrackIdsRef.current.get(peerId) || null;
    const camTracks: MediaStreamTrack[] = [];
    const screenTracks: MediaStreamTrack[] = [];
    const seenTrackIds = new Set<string>();
    const activeVideoTransceivers = pc
      .getTransceivers()
      .filter((tr) => {
        const track = tr.receiver?.track;
        if (!track || track.kind !== 'video' || track.readyState === 'ended') return false;
        if (tr.direction === 'inactive') return false;
        if (
          pc.signalingState === 'stable' &&
          (tr.currentDirection === 'inactive' || tr.currentDirection === 'sendonly')
        ) {
          return false;
        }
        return true;
      });
    const hasMultipleVideo = activeVideoTransceivers.length > 1;

    for (const transceiver of pc.getTransceivers()) {
      const track = transceiver.receiver?.track;
      if (!track || track.readyState === 'ended' || seenTrackIds.has(track.id)) continue;
      if (transceiver.direction === 'inactive') continue;
      if (
        pc.signalingState === 'stable' &&
        (transceiver.currentDirection === 'inactive' || transceiver.currentDirection === 'sendonly')
      ) {
        continue;
      }

      const lowerLabel = (track.label || '').toLowerCase();
      const looksLikeScreenTrack =
        Boolean(screenTrackId && track.id === screenTrackId) ||
        (track.kind === 'video' &&
          (lowerLabel.includes('screen') ||
            lowerLabel.includes('display') ||
            lowerLabel.includes('window') ||
            lowerLabel.includes('monitor') ||
            lowerLabel.includes('web-contents') ||
            (hasMultipleVideo && transceiver !== activeVideoTransceivers[0])));

      if (
        track.muted &&
        !looksLikeScreenTrack &&
        transceiver.currentDirection !== 'recvonly' &&
        transceiver.currentDirection !== 'sendrecv'
      ) {
        continue;
      }
      seenTrackIds.add(track.id);
      if (looksLikeScreenTrack) {
        screenTracks.push(track);
      } else {
        camTracks.push(track);
      }
    }

    setRemoteMediaEntries((prev) => {
      const filtered = prev.filter((e) => e.peerId !== peerId);
      const next = [...filtered];
      if (camTracks.length > 0) {
        next.push({
          peerId,
          role: meta.role,
          displayName: meta.displayName,
          stream: new MediaStream(camTracks),
          isScreen: false,
        });
      }
      if (screenTracks.length > 0) {
        next.push({
          peerId,
          role: meta.role,
          displayName: `${meta.displayName} (Screen)`,
          stream: new MediaStream(screenTracks),
          isScreen: true,
        });
      }
      return next;
    });
  }, []);

  const closePeerConnection = useCallback((peerId: string) => {
    const pc = pcsRef.current.get(peerId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignore close error
      }
      pcsRef.current.delete(peerId);
    }
    pendingIceCandidatesRef.current.delete(peerId);
    makingOfferRef.current.delete(peerId);
    pendingNegotiationRef.current.delete(peerId);
    peerOpQueueRef.current.delete(peerId);
    remoteScreenTrackIdsRef.current.delete(peerId);
    setRemoteMediaEntries((prev) => prev.filter((e) => e.peerId !== peerId));
  }, []);

  const enqueuePeerOp = useCallback((peerId: string, fn: () => Promise<void>): Promise<void> => {
    const prev = peerOpQueueRef.current.get(peerId) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(fn)
      .catch(() => {});
    peerOpQueueRef.current.set(peerId, next);
    return next;
  }, []);

  const stopAllMedia = useCallback(() => {
    localCamStreamRef.current?.getTracks().forEach((t) => t.stop());
    localCamStreamRef.current = null;
    setLocalCameraStream(null);
    setMicEnabledSync(false);
    setCameraEnabledSync(false);

    localScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
    localScreenStreamRef.current = null;
    setLocalScreenStream(null);
    setScreenShareEnabledSync(false);

    for (const peerId of Array.from(pcsRef.current.keys())) {
      closePeerConnection(peerId);
    }
    pendingIceCandidatesRef.current.clear();
    makingOfferRef.current.clear();
    pendingNegotiationRef.current.clear();
    remoteScreenTrackIdsRef.current.clear();
    if (livekitRoomRef.current) {
      const activeRoom = livekitRoomRef.current;
      livekitRoomRef.current = null;
      try {
        activeRoom.disconnect();
      } catch {
        // Ignore disconnect error
      }
    }
    syncLiveKitLocalStreamsRef.current = null;
    setLivekitRemotePeers([]);
    setRemoteMediaEntries([]);
  }, [closePeerConnection, setCameraEnabledSync, setMicEnabledSync, setScreenShareEnabledSync]);

  const findPrimaryTransceiver = useCallback(
    (
      pc: RTCPeerConnection,
      kind: 'audio' | 'video',
      remoteScreenTrackId?: string | null
    ): RTCRtpTransceiver | null => {
      for (const tr of pc.getTransceivers()) {
        if (screenTransceiversRef.current.has(tr)) continue;
        if (remoteScreenTrackId && tr.receiver?.track?.id === remoteScreenTrackId) continue;
        const receiverKind = tr.receiver?.track?.kind;
        const senderKind = tr.sender?.track?.kind;
        if (receiverKind === kind || senderKind === kind) {
          return tr;
        }
      }
      return null;
    },
    []
  );

  const configureScreenSenderParameters = useCallback(async (sender: RTCRtpSender | null) => {
    if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
      return;
    }
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.degradationPreference = 'maintain-resolution';
      params.encodings[0] = {
        ...params.encodings[0],
        maxBitrate: 2_500_000,
        maxFramerate: 30,
      };
      await sender.setParameters(params);
    } catch {
      // Optional encoder parameters not supported in all browsers
    }
  }, []);

  const attachLocalTracksToPc = useCallback(
    async (pc: RTCPeerConnection, peerId?: string): Promise<{ addedExtraTransceiver: boolean }> => {
      if (myRoleRef.current !== 'student' && myRoleRef.current !== 'officer') {
        return { addedExtraTransceiver: false };
      }
      let addedExtraTransceiver = false;
      const remoteScreenTrackId = peerId
        ? remoteScreenTrackIdsRef.current.get(peerId) || null
        : null;

      if (!findPrimaryTransceiver(pc, 'audio', remoteScreenTrackId)) {
        pc.addTransceiver('audio', { direction: 'recvonly' });
        addedExtraTransceiver = true;
      }
      if (!findPrimaryTransceiver(pc, 'video', remoteScreenTrackId)) {
        pc.addTransceiver('video', { direction: 'recvonly' });
        addedExtraTransceiver = true;
      }

      const camStream = localCamStreamRef.current;
      const localAudioTrack = camStream?.getAudioTracks()[0] || null;
      const localVideoTrack = camStream?.getVideoTracks()[0] || null;

      const audioTr = findPrimaryTransceiver(pc, 'audio', remoteScreenTrackId);
      if (audioTr) {
        if (localAudioTrack && localAudioTrack.readyState === 'live') {
          audioTr.direction = 'sendrecv';
          if (audioTr.sender.track !== localAudioTrack) {
            await audioTr.sender.replaceTrack(localAudioTrack);
          }
          if (camStream && typeof audioTr.sender.setStreams === 'function') {
            try {
              audioTr.sender.setStreams(camStream);
            } catch {
              // Ignore optional setStreams failure
            }
          }
        } else {
          if (audioTr.sender.track) {
            await audioTr.sender.replaceTrack(null);
          }
          audioTr.direction = 'recvonly';
        }
      }

      const videoTr = findPrimaryTransceiver(pc, 'video', remoteScreenTrackId);
      if (videoTr) {
        if (localVideoTrack && localVideoTrack.readyState === 'live') {
          videoTr.direction = 'sendrecv';
          if (videoTr.sender.track !== localVideoTrack) {
            await videoTr.sender.replaceTrack(localVideoTrack);
          }
          if (camStream && typeof videoTr.sender.setStreams === 'function') {
            try {
              videoTr.sender.setStreams(camStream);
            } catch {
              // Ignore optional setStreams failure
            }
          }
        } else {
          if (videoTr.sender.track) {
            await videoTr.sender.replaceTrack(null);
          }
          videoTr.direction = 'recvonly';
        }
      }

      const screenStream = localScreenStreamRef.current;
      const screenVideoTrack = screenStream?.getVideoTracks()[0] || null;
      let existingScreenTr: RTCRtpTransceiver | null = null;
      for (const tr of pc.getTransceivers()) {
        if (screenTransceiversRef.current.has(tr)) {
          existingScreenTr = tr;
          break;
        }
      }

      if (screenVideoTrack && screenVideoTrack.readyState === 'live' && screenStream) {
        if (existingScreenTr) {
          existingScreenTr.direction = 'sendonly';
          if (existingScreenTr.sender.track !== screenVideoTrack) {
            await existingScreenTr.sender.replaceTrack(screenVideoTrack);
          }
          if (typeof existingScreenTr.sender.setStreams === 'function') {
            try {
              existingScreenTr.sender.setStreams(screenStream);
            } catch {
              // Ignore optional setStreams failure
            }
          }
          await configureScreenSenderParameters(existingScreenTr.sender);
        } else {
          const newTr = pc.addTransceiver(screenVideoTrack, {
            direction: 'sendonly',
            streams: [screenStream],
          });
          screenTransceiversRef.current.add(newTr);
          addedExtraTransceiver = true;
          await configureScreenSenderParameters(newTr.sender);
        }
      } else if (existingScreenTr) {
        if (existingScreenTr.sender.track) {
          await existingScreenTr.sender.replaceTrack(null);
        }
        existingScreenTr.direction = 'inactive';
      }
      return { addedExtraTransceiver };
    },
    [configureScreenSenderParameters, findPrimaryTransceiver]
  );

  const buildMediaStatePayload = useCallback(() => {
    const screenVideoTrack = localScreenStreamRef.current?.getVideoTracks()[0];
    return {
      screenTrackId: screenVideoTrack ? screenVideoTrack.id : null,
      hasLiveCallMedia:
        micEnabledRef.current || cameraEnabledRef.current || screenShareEnabledRef.current,
    };
  }, []);

  const getOrCreatePc = useCallback(
    (peerId: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      pcsRef.current.set(peerId, pc);

      pc.onicecandidate = (ev) => {
        if (ev.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'webrtc:ice-candidate',
              targetPeerId: peerId,
              candidate: ev.candidate.toJSON(),
            })
          );
        }
      };

      pc.ontrack = (ev) => {
        const track = ev.track;
        track.onended = () => syncRemoteEntriesFromPc(peerId, pc);
        track.onmute = () => syncRemoteEntriesFromPc(peerId, pc);
        track.onunmute = () => syncRemoteEntriesFromPc(peerId, pc);
        syncRemoteEntriesFromPc(peerId, pc);
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          syncRemoteEntriesFromPc(peerId, pc);
        }
      };

      return pc;
    },
    [syncRemoteEntriesFromPc]
  );

  const sendOfferToPeer = useCallback(
    async (peerId: string) => {
      if (myRoleRef.current === 'admin_monitor' || myRoleRef.current === 'viewer_monitor') return;
      if (providerRef.current === 'livekit') return;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;

      await enqueuePeerOp(peerId, async () => {
        const activeWs = wsRef.current;
        if (!activeWs || activeWs.readyState !== WebSocket.OPEN) return;
        const pc = getOrCreatePc(peerId);
        if (makingOfferRef.current.get(peerId) || pc.signalingState !== 'stable') {
          pendingNegotiationRef.current.set(peerId, true);
          return;
        }

        makingOfferRef.current.set(peerId, true);
        pendingNegotiationRef.current.delete(peerId);
        try {
          await attachLocalTracksToPc(pc, peerId);
          if (pc.signalingState !== 'stable') {
            pendingNegotiationRef.current.set(peerId, true);
            return;
          }
          const offer = await pc.createOffer();
          if (pc.signalingState !== 'stable') {
            pendingNegotiationRef.current.set(peerId, true);
            return;
          }
          await pc.setLocalDescription(offer);
          activeWs.send(
            JSON.stringify({
              type: 'webrtc:offer',
              targetPeerId: peerId,
              sdp: pc.localDescription,
              mediaState: buildMediaStatePayload(),
            })
          );
        } catch {
          // Ignore transient negotiation race
        } finally {
          makingOfferRef.current.set(peerId, false);
        }
      });

      const pcAfter = pcsRef.current.get(peerId);
      if (pcAfter && pcAfter.signalingState === 'stable' && pendingNegotiationRef.current.get(peerId)) {
        pendingNegotiationRef.current.delete(peerId);
        queueMicrotask(() => void sendOfferToPeer(peerId));
      }
    },
    [attachLocalTracksToPc, buildMediaStatePayload, enqueuePeerOp, getOrCreatePc]
  );

  const renegotiateAllPeers = useCallback(async () => {
    if (providerRef.current === 'livekit') return;
    for (const [peerId] of peerMetaRef.current.entries()) {
      if (peerId === myPeerIdRef.current) continue;
      await sendOfferToPeer(peerId);
    }
  }, [sendOfferToPeer]);

  const syncActiveModesToServer = useCallback(
    (camOn: boolean, micOn: boolean, screenOn: boolean) => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) return;
      if (myRoleRef.current === 'admin_monitor' || myRoleRef.current === 'viewer_monitor') return;
      const activeModes: LiveSupportMode[] = [];
      if (camOn) activeModes.push('video');
      if (micOn) activeModes.push('audio');
      if (screenOn) activeModes.push('screen_share');
      wsRef.current.send(JSON.stringify({ type: 'session:modes', activeModes }));
    },
    []
  );

  // Connect to LiveKit SFU when LIVEKIT_* is configured
  const connectLiveKitIfConfigured = useCallback(
    async (sid: string) => {
      let room: Room | null = null;
      try {
        const tokenRes = await api.getLiveSupportMediaToken(sid, asRole);
        iceServersRef.current =
          tokenRes.iceServers?.length > 0 ? tokenRes.iceServers : iceServersRef.current;
        providerRef.current = tokenRes.provider;
        setMediaProvider(tokenRes.provider);

        if (tokenRes.provider !== 'livekit' || !tokenRes.livekitUrl || !tokenRes.token) {
          return;
        }

        room = new Room({ adaptiveStream: true, dynacast: true });

        const rebuildLiveKitRemotes = () => {
          if (!room) return;
          const entries: RemoteMediaStreamEntry[] = [];
          const lkPeers: PeerPresence[] = [];
          room.remoteParticipants.forEach((participant: RemoteParticipant) => {
            const pRole: PeerPresence['role'] = participant.identity.startsWith('student:')
              ? 'student'
              : participant.identity.startsWith('admin_monitor:')
                ? 'admin_monitor'
                : participant.identity.startsWith('viewer_monitor:')
                  ? 'viewer_monitor'
                  : 'officer';
            lkPeers.push({
              peerId: participant.identity,
              role: pRole,
              displayName: participant.name || participant.identity,
            });
            const camTracks: MediaStreamTrack[] = [];
            const screenTracks: MediaStreamTrack[] = [];
            participant.trackPublications.forEach((pub) => {
              const track = pub.track as RemoteTrack | undefined;
              if (!track || track.mediaStreamTrack.readyState === 'ended') return;
              if (pub.source === Track.Source.ScreenShare) {
                screenTracks.push(track.mediaStreamTrack);
              } else {
                camTracks.push(track.mediaStreamTrack);
              }
            });
            if (camTracks.length > 0) {
              entries.push({
                peerId: participant.identity,
                role: pRole,
                displayName: participant.name || participant.identity,
                stream: new MediaStream(camTracks),
                isScreen: false,
              });
            }
            if (screenTracks.length > 0) {
              entries.push({
                peerId: participant.identity,
                role: pRole,
                displayName: `${participant.name || 'Participant'} (Screen)`,
                stream: new MediaStream(screenTracks),
                isScreen: true,
              });
            }
          });
          setLivekitRemotePeers(lkPeers);
          setRemoteMediaEntries(entries);
        };

        const syncLiveKitLocalStreams = () => {
          if (!room) return;
          const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
          const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
          const screenPub = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
          const camTracks: MediaStreamTrack[] = [];
          if (
            camPub?.track?.mediaStreamTrack &&
            camPub.track.mediaStreamTrack.readyState === 'live' &&
            !camPub.isMuted
          ) {
            camTracks.push(camPub.track.mediaStreamTrack);
          }
          if (
            micPub?.track?.mediaStreamTrack &&
            micPub.track.mediaStreamTrack.readyState === 'live' &&
            !micPub.isMuted
          ) {
            camTracks.push(micPub.track.mediaStreamTrack);
          }
          setLocalCameraStream(camTracks.length > 0 ? new MediaStream(camTracks) : null);
          setLocalScreenStream(
            screenPub?.track?.mediaStreamTrack &&
              screenPub.track.mediaStreamTrack.readyState === 'live'
              ? new MediaStream([screenPub.track.mediaStreamTrack])
              : null
          );
        };

        syncLiveKitLocalStreamsRef.current = syncLiveKitLocalStreams;

        room.on(RoomEvent.TrackPublished, rebuildLiveKitRemotes);
        room.on(RoomEvent.TrackSubscribed, rebuildLiveKitRemotes);
        room.on(RoomEvent.TrackUnsubscribed, rebuildLiveKitRemotes);
        room.on(RoomEvent.TrackStreamStateChanged, rebuildLiveKitRemotes);
        room.on(RoomEvent.ParticipantConnected, rebuildLiveKitRemotes);
        room.on(RoomEvent.ParticipantDisconnected, rebuildLiveKitRemotes);
        room.on(RoomEvent.TrackMuted, () => {
          rebuildLiveKitRemotes();
          syncLiveKitLocalStreams();
        });
        room.on(RoomEvent.TrackUnmuted, () => {
          rebuildLiveKitRemotes();
          syncLiveKitLocalStreams();
        });
        room.on(RoomEvent.LocalTrackPublished, syncLiveKitLocalStreams);
        room.on(RoomEvent.LocalTrackUnpublished, (pub: LocalTrackPublication) => {
          syncLiveKitLocalStreams();
          if (pub.source === Track.Source.ScreenShare) {
            setScreenShareEnabledSync(false);
            syncActiveModesToServer(cameraEnabledRef.current, micEnabledRef.current, false);
          } else if (pub.source === Track.Source.Camera) {
            setCameraEnabledSync(false);
            syncActiveModesToServer(false, micEnabledRef.current, screenShareEnabledRef.current);
          } else if (pub.source === Track.Source.Microphone) {
            setMicEnabledSync(false);
            syncActiveModesToServer(cameraEnabledRef.current, false, screenShareEnabledRef.current);
          }
        });
        room.on(RoomEvent.Reconnecting, () => {
          if (mountedRef.current && livekitRoomRef.current === room) {
            setError('মিডিয়া সংযোগ পুনরায় যুক্ত হচ্ছে…');
          }
        });
        room.on(RoomEvent.Reconnected, () => {
          if (mountedRef.current && livekitRoomRef.current === room) {
            setError(null);
            rebuildLiveKitRemotes();
            syncLiveKitLocalStreams();
          }
        });
        room.on(RoomEvent.Disconnected, () => {
          if (!mountedRef.current || livekitRoomRef.current !== room) return;
          setLivekitRemotePeers([]);
          setRemoteMediaEntries([]);
          setLocalCameraStream(null);
          setLocalScreenStream(null);
          setCameraEnabledSync(false);
          setMicEnabledSync(false);
          setScreenShareEnabledSync(false);
        });

        await room.connect(tokenRes.livekitUrl, tokenRes.token);
        if (!mountedRef.current) {
          room.disconnect();
          return;
        }
        livekitRoomRef.current = room;
        rebuildLiveKitRemotes();
        syncLiveKitLocalStreams();
      } catch {
        if (room) {
          try {
            room.disconnect();
          } catch {
            // Ignore cleanup error
          }
        }
        livekitRoomRef.current = null;
        syncLiveKitLocalStreamsRef.current = null;
        // Graceful fallback to direct WebRTC P2P when LiveKit server is unreachable
        providerRef.current = 'webrtc';
        setMediaProvider('webrtc');
      }
    },
    [
      asRole,
      setCameraEnabledSync,
      setMicEnabledSync,
      setScreenShareEnabledSync,
      syncActiveModesToServer,
    ]
  );

  // Hydrate initial session & open WebSocket
  useEffect(() => {
    mountedRef.current = true;
    setStudentCallResponse(null);
    if (!open || !sessionId) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const loadAndConnect = async () => {
      try {
        const detail = await api.getLiveSupportSession(sessionId, asRole);
        if (cancelled || !mountedRef.current) return;

        setSession(detail.session);
        setParticipants(detail.participants);
        setMessages(detail.messages);
        setFiles(detail.files);
        setEvents(detail.events);
        setViewerRole(detail.viewerRole);
        myRoleRef.current = detail.viewerRole;
        const initialProvider: LiveMediaProvider = detail.session.mediaProvider || 'webrtc';
        providerRef.current = initialProvider;
        setMediaProvider(initialProvider);

        const connectWs = (attempt = 0) => {
          if (cancelled || !mountedRef.current) return;
          const wsUrl = buildLiveSupportWebSocketUrl({
            mode: 'session',
            sessionId,
            monitor: asRole === 'monitor',
            asRole,
          });
          const ws = new WebSocket(wsUrl);
          wsRef.current = ws;

          ws.onopen = () => {
            if (!mountedRef.current) return;
            setWsConnected(true);
            heartbeatTimerRef.current = window.setInterval(() => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'ping' }));
              }
            }, 20000);
          };

          ws.onmessage = async (ev) => {
            let msg: any;
            try {
              msg = JSON.parse(String(ev.data));
            } catch {
              return;
            }

            if (msg.type === 'session:welcome') {
              myPeerIdRef.current = msg.peerId;
              setMyPeerId(msg.peerId);
              myRoleRef.current = msg.role;
              setViewerRole(msg.role);
              if (msg.session) setSession(msg.session);
              if (msg.participants) setParticipants(msg.participants);
              if (msg.messages) setMessages(msg.messages);
              if (msg.files) setFiles(msg.files);
              if (msg.events) setEvents(msg.events);

              const peers: PeerPresence[] = Array.isArray(msg.peers) ? msg.peers : [];
              setConnectedPeers(peers);
              peerMetaRef.current.clear();
              for (const p of peers) {
                peerMetaRef.current.set(p.peerId, p);
              }

              // Initiate WebRTC offers to existing peers when deterministic tie-break matches
              if (
                providerRef.current === 'webrtc' &&
                (msg.role === 'student' || msg.role === 'officer')
              ) {
                for (const p of peers) {
                  if (p.peerId === msg.peerId) continue;
                  const shouldInitiate =
                    p.role === 'admin_monitor' ||
                    p.role === 'viewer_monitor' ||
                    msg.peerId < p.peerId;
                  if (shouldInitiate) {
                    void sendOfferToPeer(p.peerId);
                  }
                }
              }
              return;
            }

            if (msg.type === 'session:snapshot') {
              if (msg.session) setSession(msg.session);
              if (msg.participants) setParticipants(msg.participants);
              if (msg.messages) setMessages(msg.messages);
              if (msg.files) setFiles(msg.files);
              if (msg.events) setEvents(msg.events);
              return;
            }

            if (msg.type === 'peer:joined') {
              const peers: PeerPresence[] = Array.isArray(msg.peers) ? msg.peers : [];
              setConnectedPeers(peers);
              peerMetaRef.current.clear();
              for (const p of peers) {
                peerMetaRef.current.set(p.peerId, p);
              }
              if (
                providerRef.current === 'webrtc' &&
                msg.peerId &&
                msg.peerId !== myPeerIdRef.current &&
                (myRoleRef.current === 'student' || myRoleRef.current === 'officer')
              ) {
                const isTargetMonitor =
                  msg.role === 'admin_monitor' || msg.role === 'viewer_monitor';
                if (isTargetMonitor || (myPeerIdRef.current && myPeerIdRef.current < msg.peerId)) {
                  void sendOfferToPeer(msg.peerId);
                }
              }
              return;
            }

            if (msg.type === 'peer:left') {
              const peers: PeerPresence[] = Array.isArray(msg.peers) ? msg.peers : [];
              setConnectedPeers(peers);
              if (msg.peerId) {
                peerMetaRef.current.delete(msg.peerId);
                closePeerConnection(msg.peerId);
              }
              return;
            }

            if (msg.type === 'session:chat_message' && msg.message) {
              setMessages((prev) =>
                prev.some((m) => m.id === msg.message.id) ? prev : [...prev, msg.message]
              );
              return;
            }

            if (msg.type === 'session:file_shared' && msg.file) {
              setFiles((prev) =>
                prev.some((f) => f.id === msg.file.id) ? prev : [msg.file, ...prev]
              );
              return;
            }

            if (msg.type === 'session:file_revoked' && msg.file) {
              setFiles((prev) => prev.map((f) => (f.id === msg.file.id ? msg.file : f)));
              return;
            }

            if (msg.type === 'session:ended') {
              if (msg.session) setSession(msg.session);
              stopAllMedia();
              return;
            }

            if (msg.type === 'session:accepted' && msg.session) {
              setSession(msg.session);
              return;
            }

            if (msg.type === 'session:student_answered') {
              if (msg.session) setSession(msg.session);
              setStudentCallResponse({
                type: 'answered',
                studentName: msg.studentName,
                ts: Date.now(),
              });
              return;
            }

            if (msg.type === 'session:student_declined') {
              setStudentCallResponse({
                type: 'declined',
                studentName: msg.studentName,
                ts: Date.now(),
              });
              return;
            }

            // WebRTC Signaling Handlers
            if (providerRef.current === 'webrtc' && msg.fromPeerId) {
              const flushPendingIce = async (peerId: string, pc: RTCPeerConnection) => {
                const queued = pendingIceCandidatesRef.current.get(peerId);
                if (!queued || queued.length === 0) return;
                pendingIceCandidatesRef.current.delete(peerId);
                for (const candidate of queued) {
                  try {
                    await pc.addIceCandidate(new RTCIceCandidate(candidate));
                  } catch {
                    // Ignore late/stale candidate
                  }
                }
              };

              if (msg.type === 'webrtc:offer' && msg.sdp) {
                if (msg.mediaState && 'screenTrackId' in msg.mediaState) {
                  remoteScreenTrackIdsRef.current.set(
                    msg.fromPeerId,
                    msg.mediaState.screenTrackId || null
                  );
                }
                await enqueuePeerOp(msg.fromPeerId, async () => {
                  const pc = getOrCreatePc(msg.fromPeerId);
                  const makingOffer = Boolean(makingOfferRef.current.get(msg.fromPeerId));
                  const offerCollision = makingOffer || pc.signalingState !== 'stable';
                  const isMonitorRole =
                    myRoleRef.current === 'admin_monitor' || myRoleRef.current === 'viewer_monitor';
                  const polite =
                    isMonitorRole ||
                    Boolean(myPeerIdRef.current && myPeerIdRef.current < String(msg.fromPeerId));

                  if (offerCollision && !polite) {
                    return;
                  }

                  try {
                    if (pc.signalingState !== 'stable') {
                      await pc.setLocalDescription({ type: 'rollback' });
                    }
                    await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
                    const { addedExtraTransceiver } = await attachLocalTracksToPc(pc, msg.fromPeerId);
                    await flushPendingIce(msg.fromPeerId, pc);
                    const answer = await pc.createAnswer();
                    await pc.setLocalDescription(answer);
                    if (ws.readyState === WebSocket.OPEN) {
                      ws.send(
                        JSON.stringify({
                          type: 'webrtc:answer',
                          targetPeerId: msg.fromPeerId,
                          sdp: pc.localDescription,
                          mediaState: buildMediaStatePayload(),
                        })
                      );
                    }
                    syncRemoteEntriesFromPc(msg.fromPeerId, pc);
                    if (addedExtraTransceiver) {
                      pendingNegotiationRef.current.set(msg.fromPeerId, true);
                    }
                  } catch {
                    // Ignore SDP collision
                  }
                });
                const pcAfter = pcsRef.current.get(msg.fromPeerId);
                if (
                  pcAfter &&
                  pcAfter.signalingState === 'stable' &&
                  pendingNegotiationRef.current.get(msg.fromPeerId)
                ) {
                  pendingNegotiationRef.current.delete(msg.fromPeerId);
                  queueMicrotask(() => void sendOfferToPeer(msg.fromPeerId));
                }
                return;
              }

              if (msg.type === 'webrtc:answer' && msg.sdp) {
                if (msg.mediaState && 'screenTrackId' in msg.mediaState) {
                  remoteScreenTrackIdsRef.current.set(
                    msg.fromPeerId,
                    msg.mediaState.screenTrackId || null
                  );
                }
                await enqueuePeerOp(msg.fromPeerId, async () => {
                  const pc = pcsRef.current.get(msg.fromPeerId);
                  if (pc) {
                    try {
                      await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
                      await flushPendingIce(msg.fromPeerId, pc);
                      syncRemoteEntriesFromPc(msg.fromPeerId, pc);
                    } catch {
                      // Ignore answer error
                    }
                  }
                });
                const pcAfter = pcsRef.current.get(msg.fromPeerId);
                if (
                  pcAfter &&
                  pcAfter.signalingState === 'stable' &&
                  pendingNegotiationRef.current.get(msg.fromPeerId)
                ) {
                  pendingNegotiationRef.current.delete(msg.fromPeerId);
                  queueMicrotask(() => void sendOfferToPeer(msg.fromPeerId));
                }
                return;
              }

              if (msg.type === 'webrtc:ice-candidate' && msg.candidate) {
                const pc = getOrCreatePc(msg.fromPeerId);
                if (!pc.remoteDescription || !pc.remoteDescription.type) {
                  const queue = pendingIceCandidatesRef.current.get(msg.fromPeerId) || [];
                  queue.push(msg.candidate);
                  pendingIceCandidatesRef.current.set(msg.fromPeerId, queue.slice(-64));
                  return;
                }
                try {
                  await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
                } catch {
                  // Ignore late ICE candidate
                }
              }
            }
          };

          ws.onclose = () => {
            if (!mountedRef.current) return;
            setWsConnected(false);
            if (heartbeatTimerRef.current !== null) {
              window.clearInterval(heartbeatTimerRef.current);
              heartbeatTimerRef.current = null;
            }
            if (!cancelled && attempt < 5) {
              const delay = Math.min(8000, 1000 * Math.pow(2, attempt));
              reconnectTimerRef.current = window.setTimeout(() => connectWs(attempt + 1), delay);
            }
          };
        };

        connectWs(0);

        // Fetch media token / connect LiveKit in parallel without delaying WS chat/signaling
        void connectLiveKitIfConfigured(sessionId).then(() => {
          if (cancelled || !mountedRef.current) return;
          if (providerRef.current === 'webrtc' && peerMetaRef.current.size > 0) {
            for (const [peerId] of peerMetaRef.current.entries()) {
              if (peerId === myPeerIdRef.current) continue;
              const peer = peerMetaRef.current.get(peerId);
              const isMonitorTarget =
                peer?.role === 'admin_monitor' || peer?.role === 'viewer_monitor';
              if (
                isMonitorTarget ||
                (myPeerIdRef.current && myPeerIdRef.current < peerId)
              ) {
                void sendOfferToPeer(peerId);
              }
            }
          }
        });
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load live support session.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadAndConnect();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (heartbeatTimerRef.current !== null) {
        window.clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // Ignore close error
        }
        wsRef.current = null;
      }
      stopAllMedia();
    };
  }, [
    asRole,
    attachLocalTracksToPc,
    buildMediaStatePayload,
    closePeerConnection,
    connectLiveKitIfConfigured,
    getOrCreatePc,
    open,
    sendOfferToPeer,
    sessionId,
    stopAllMedia,
    syncRemoteEntriesFromPc,
  ]);

  const isIframePolicyDisallowed = useCallback((feature: 'camera' | 'microphone' | 'display-capture') => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return false;
    const inIframe = window.self !== window.top;
    if (!inIframe) return false;
    const docAny = document as unknown as {
      permissionsPolicy?: { allowsFeature?: (f: string) => boolean };
      featurePolicy?: { allowsFeature?: (f: string) => boolean };
    };
    const checker = docAny.permissionsPolicy?.allowsFeature || docAny.featurePolicy?.allowsFeature;
    if (typeof checker === 'function') {
      try {
        return !checker.call(docAny.permissionsPolicy || docAny.featurePolicy, feature);
      } catch {
        return false;
      }
    }
    return false;
  }, []);

  const reportMediaFailure = useCallback(
    (err: unknown, kind: 'mic' | 'camera' | 'screen') => {
      const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : '';
      const rawMsg = err instanceof Error ? err.message : String(err || '');
      const lowerMsg = rawMsg.toLowerCase();
      const inIframe = typeof window !== 'undefined' && window.self !== window.top;
      const featureName =
        kind === 'mic' ? 'microphone' : kind === 'camera' ? 'camera' : 'display-capture';
      const policyBlocked =
        isIframePolicyDisallowed(featureName) ||
        lowerMsg.includes('permissions policy') ||
        lowerMsg.includes('feature policy') ||
        lowerMsg.includes('disallowed by');

      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setMediaPolicyBlocked(false);
        setError('নিরাপদ HTTPS সংযোগ ছাড়া ব্রাউজার ক্যামেরা, মাইক্রোফোন বা স্ক্রিন শেয়ার অনুমোদন করে না।');
        return;
      }

      if (policyBlocked && inIframe) {
        setMediaPolicyBlocked(true);
        if (kind === 'camera') {
          setError(
            'এই embedded preview iframe থেকে ক্যামেরা ব্যবহারে ব্রাউজারের Permissions Policy বাধা দিচ্ছে। দয়া করে নিচের "নতুন ট্যাবে খুলুন" বাটনে ক্লিক করে সরাসরি পেজটি খুলুন অথবা রিলোড করুন।'
          );
        } else if (kind === 'screen') {
          setError(
            'এই embedded preview iframe-এ Screen Share (display-capture) অনুমোদিত নয়। নিচের "নতুন ট্যাবে খুলুন" বাটনে ক্লিক করে সরাসরি ব্রাউজার ট্যাবে খুললে স্ক্রিন শেয়ার কাজ করবে।'
          );
        } else {
          setError(
            'এই embedded preview iframe-এ মাইক্রোফোন নীতিগতভাবে সীমাবদ্ধ। সরাসরি নতুন ট্যাবে খুলে চেষ্টা করুন।'
          );
        }
        return;
      }

      setMediaPolicyBlocked(false);

      if (kind === 'camera') {
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setError('আপনার ডিভাইসে কোনো ক্যামেরা পাওয়া যায়নি। ক্যামেরা সংযুক্ত আছে কিনা দেখুন।');
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          setError(
            'ক্যামেরাটি অন্য কোনো অ্যাপ (যেমন Zoom, Meet, OBS বা অন্য ব্রাউজার ট্যাব) ব্যবহার করছে। সেটি বন্ধ করে আবার চেষ্টা করুন।'
          );
        } else if (name === 'OverconstrainedError') {
          setError('ক্যামেরার রেজোলিউশন সাপোর্ট করেনি। আবার চেষ্টা করুন।');
        } else if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setError(
            `ক্যামেরা অনুমতি পাওয়া যায়নি (${rawMsg || 'NotAllowedError'})। ব্রাউজারের অ্যাড্রেস বারের Camera আইকন থেকে Allow দিন অথবা নতুন ট্যাবে খুলুন।`
          );
        } else {
          setError(`ক্যামেরা চালু করা যায়নি (${name || 'Error'}: ${rawMsg || 'Unknown error'})।`);
        }
        return;
      }

      if (kind === 'screen') {
        const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
        const isIOS = /iPhone|iPad|iPod/i.test(ua);
        const isInApp = /FBAN|FBAV|Instagram|Messenger|Line\/|Twitter|WhatsApp|Snapchat/i.test(ua);
        const isMobile = isIOS || /Android|Mobile/i.test(ua);

        if (name === 'AbortError') {
          setError('স্ক্রিন শেয়ার নির্বাচন বাতিল করা হয়েছে।');
        } else if (name === 'NotSupportedError' || lowerMsg.includes('not supported')) {
          if (isIOS) {
            setError(
              'iPhone/iPad ব্রাউজারে Apple সরাসরি স্ক্রিন শেয়ার অনুমোদন করে না। অনুগ্রহ করে কল চলাকালে "ফাইল/স্ক্রিনশট" পাঠান অথবা ব্যাক ক্যামেরা চালু করে স্ক্রিন দেখান।'
            );
          } else if (isInApp) {
            setError(
              'Messenger/Facebook/WhatsApp-এর ভেতরের ব্রাউজারে স্ক্রিন শেয়ার কাজ করে না। ডান উপরের মেনু (⋮) থেকে "Open in Chrome" চাপুন, তারপর আবার স্ক্রিন শেয়ার করুন।'
            );
          } else if (isMobile) {
            setError(
              'আপনার মোবাইলের এই ব্রাউজারে স্ক্রিন শেয়ার সাপোর্ট করে না। অনুগ্রহ করে Google Chrome ব্যবহার করুন, অথবা "ফাইল/স্ক্রিনশট" পাঠান বা ব্যাক ক্যামেরা চালু করে দেখান।'
            );
          } else {
            setError(
              'এই ব্রাউজারে স্ক্রিন শেয়ার সাপোর্ট করছে না। অনুগ্রহ করে Google Chrome বা Edge ব্যবহার করুন।'
            );
          }
        } else if (name === 'NotFoundError') {
          setError('শেয়ার করার মতো কোনো স্ক্রিন বা উইন্ডো পাওয়া যায়নি।');
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          setError(
            isMobile
              ? 'মোবাইল স্ক্রিন ক্যাপচার শুরু করতে পারেনি। ব্রাউজারটি রিস্টার্ট করুন অথবা স্ক্রিনশট/ব্যাক ক্যামেরা দিয়ে দেখান।'
              : 'অপারেটিং সিস্টেম স্ক্রিন ক্যাপচার শুরু করতে পারেনি। ব্রাউজার Screen Recording অনুমতি চেক করুন।'
          );
        } else if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          if (inIframe) {
            setMediaPolicyBlocked(true);
            setError(
              `স্ক্রিন শেয়ার চালু করা যায়নি (${rawMsg || 'NotAllowedError'})। Embedded iframe থেকে স্ক্রিন শেয়ার ব্লক হতে পারে—নিচের "নতুন ট্যাবে খুলুন" বাটনে ক্লিক করে সরাসরি খুলুন।`
            );
          } else {
            setError(
              isMobile
                ? 'স্ক্রিন শেয়ারের অনুমতি দেওয়া হয়নি। পপ-আপ এলে "Start now / Allow" চাপুন, অথবা স্ক্রিনশট/ব্যাক ক্যামেরা ব্যবহার করুন।'
                : 'স্ক্রিন শেয়ারের অনুমতি দেওয়া হয়নি বা OS-এর Screen Recording পারমিশন বন্ধ আছে।'
            );
          }
        } else {
          setError(
            isMobile
              ? `মোবাইলে স্ক্রিন শেয়ার শুরু করা যায়নি (${name || 'Error'})। অনুগ্রহ করে Google Chrome-এ খুলুন অথবা স্ক্রিনশট/ব্যাক ক্যামেরা ব্যবহার করুন।`
              : `স্ক্রিন শেয়ার শুরু করা যায়নি (${name || 'Error'}: ${rawMsg || 'Unknown error'})।`
          );
        }
        return;
      }

      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setError('ডিভাইসে কোনো মাইক্রোফোন পাওয়া যায়নি।');
      } else if (name === 'NotReadableError') {
        setError('মাইক্রোফোনটি অন্য কোনো অ্যাপ ব্যবহার করছে।');
      } else {
        setError('মাইক্রোফোন অ্যাক্সেস পাওয়া যায়নি। ব্রাউজার থেকে মাইক্রোফোন অনুমতি দিন।');
      }
    },
    [isIframePolicyDisallowed]
  );

  const toggleMicrophone = useCallback(async (): Promise<boolean> => {
    if (isMonitor || mediaBusyRef.current === 'mic') return micEnabledRef.current;
    mediaBusyRef.current = 'mic';
    setMediaBusy('mic');
    setError(null);
    setMediaPolicyBlocked(false);
    unlockMediaPlayback();
    try {
      if (
        providerRef.current === 'livekit' &&
        livekitRoomRef.current &&
        livekitRoomRef.current.state === ConnectionState.Connected
      ) {
        const next = !micEnabledRef.current;
        try {
          await livekitRoomRef.current.localParticipant.setMicrophoneEnabled(next);
          setMicEnabledSync(next);
          syncLiveKitLocalStreamsRef.current?.();
          syncActiveModesToServer(cameraEnabledRef.current, next, screenShareEnabledRef.current);
          return next;
        } catch (err) {
          reportMediaFailure(err, 'mic');
          return micEnabledRef.current;
        }
      }

      if (micEnabledRef.current) {
        localCamStreamRef.current?.getAudioTracks().forEach((t) => {
          t.enabled = false;
          t.stop();
          localCamStreamRef.current?.removeTrack(t);
        });
        setMicEnabledSync(false);
        if (!cameraEnabledRef.current) {
          localCamStreamRef.current = null;
          setLocalCameraStream(null);
        } else if (localCamStreamRef.current) {
          setLocalCameraStream(new MediaStream(localCamStreamRef.current.getTracks()));
        }
        syncActiveModesToServer(cameraEnabledRef.current, false, screenShareEnabledRef.current);
        await renegotiateAllPeers();
        return false;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        reportMediaFailure(new DOMException('getUserMedia unavailable', 'NotSupportedError'), 'mic');
        return false;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const audioTrack = stream.getAudioTracks()[0];
        if (!localCamStreamRef.current) {
          localCamStreamRef.current = new MediaStream([audioTrack]);
        } else {
          localCamStreamRef.current.addTrack(audioTrack);
        }
        setLocalCameraStream(new MediaStream(localCamStreamRef.current.getTracks()));
        setMicEnabledSync(true);
        syncActiveModesToServer(cameraEnabledRef.current, true, screenShareEnabledRef.current);
        await renegotiateAllPeers();
        return true;
      } catch (err) {
        reportMediaFailure(err, 'mic');
        return false;
      }
    } finally {
      mediaBusyRef.current = null;
      setMediaBusy(null);
    }
  }, [
    isMonitor,
    renegotiateAllPeers,
    reportMediaFailure,
    setMicEnabledSync,
    syncActiveModesToServer,
    unlockMediaPlayback,
  ]);

  const toggleCamera = useCallback(async (): Promise<boolean> => {
    if (isMonitor || mediaBusyRef.current === 'camera') return cameraEnabledRef.current;
    mediaBusyRef.current = 'camera';
    setMediaBusy('camera');
    setError(null);
    setMediaPolicyBlocked(false);
    unlockMediaPlayback();
    try {
      if (
        providerRef.current === 'livekit' &&
        livekitRoomRef.current &&
        livekitRoomRef.current.state === ConnectionState.Connected
      ) {
        const next = !cameraEnabledRef.current;
        try {
          await livekitRoomRef.current.localParticipant.setCameraEnabled(next);
          setCameraEnabledSync(next);
          syncLiveKitLocalStreamsRef.current?.();
          syncActiveModesToServer(next, micEnabledRef.current, screenShareEnabledRef.current);
          return next;
        } catch (err) {
          reportMediaFailure(err, 'camera');
          return cameraEnabledRef.current;
        }
      }

      if (cameraEnabledRef.current) {
        localCamStreamRef.current?.getVideoTracks().forEach((t) => {
          t.stop();
          localCamStreamRef.current?.removeTrack(t);
        });
        setCameraEnabledSync(false);
        if (!micEnabledRef.current) {
          localCamStreamRef.current = null;
          setLocalCameraStream(null);
        } else if (localCamStreamRef.current) {
          setLocalCameraStream(new MediaStream(localCamStreamRef.current.getTracks()));
        }
        syncActiveModesToServer(false, micEnabledRef.current, screenShareEnabledRef.current);
        await renegotiateAllPeers();
        return false;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        reportMediaFailure(new DOMException('getUserMedia unavailable', 'NotSupportedError'), 'camera');
        return false;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          });
        } catch (constraintErr) {
          const errName = constraintErr instanceof DOMException ? constraintErr.name : '';
          if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
            throw constraintErr;
          }
          stream = await navigator.mediaDevices.getUserMedia({ video: true });
        }
        const videoTrack = stream.getVideoTracks()[0];
        if (!localCamStreamRef.current) {
          localCamStreamRef.current = new MediaStream([videoTrack]);
        } else {
          localCamStreamRef.current.addTrack(videoTrack);
        }
        setLocalCameraStream(new MediaStream(localCamStreamRef.current.getTracks()));
        setCameraEnabledSync(true);
        syncActiveModesToServer(true, micEnabledRef.current, screenShareEnabledRef.current);
        await renegotiateAllPeers();
        return true;
      } catch (err) {
        reportMediaFailure(err, 'camera');
        return false;
      }
    } finally {
      mediaBusyRef.current = null;
      setMediaBusy(null);
    }
  }, [
    isMonitor,
    renegotiateAllPeers,
    reportMediaFailure,
    setCameraEnabledSync,
    syncActiveModesToServer,
    unlockMediaPlayback,
  ]);

  const enableCallMedia = useCallback(
    async (opts: { audio?: boolean; video?: boolean }): Promise<{ audioOk: boolean; videoOk: boolean }> => {
      if (isMonitor) return { audioOk: false, videoOk: false };
      let audioOk = micEnabledRef.current;
      let videoOk = cameraEnabledRef.current;

      if (opts.audio && !micEnabledRef.current) {
        audioOk = await toggleMicrophone();
      }
      if (opts.video && !cameraEnabledRef.current) {
        videoOk = await toggleCamera();
      }
      return { audioOk, videoOk };
    },
    [isMonitor, toggleCamera, toggleMicrophone]
  );

  const stopScreenShare = useCallback(async () => {
    if (
      providerRef.current === 'livekit' &&
      livekitRoomRef.current &&
      livekitRoomRef.current.state === ConnectionState.Connected
    ) {
      try {
        await livekitRoomRef.current.localParticipant.setScreenShareEnabled(false);
      } catch {
        // Ignore stop error
      }
      setScreenShareEnabledSync(false);
      syncLiveKitLocalStreamsRef.current?.();
      syncActiveModesToServer(cameraEnabledRef.current, micEnabledRef.current, false);
      return;
    }
    const screenTracks = localScreenStreamRef.current?.getTracks() || [];
    screenTracks.forEach((t) => t.stop());
    localScreenStreamRef.current = null;
    setLocalScreenStream(null);
    setScreenShareEnabledSync(false);
    syncActiveModesToServer(cameraEnabledRef.current, micEnabledRef.current, false);
    await renegotiateAllPeers();
  }, [renegotiateAllPeers, setScreenShareEnabledSync, syncActiveModesToServer]);

  const captureScreenStream = useCallback(async (): Promise<MediaStream | null> => {
    setError(null);
    setMediaPolicyBlocked(false);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      reportMediaFailure(
        new DOMException('getDisplayMedia is not supported in this browser or context', 'NotSupportedError'),
        'screen'
      );
      return null;
    }

    try {
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
      const isMobile = /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia(
          isMobile
            ? ({
                video: {
                  width: { ideal: 1280, max: 1920 },
                  height: { ideal: 720, max: 1280 },
                  frameRate: { ideal: 15, max: 30 },
                },
                audio: false,
              } as DisplayMediaStreamOptions)
            : ({
                video: {
                  width: { ideal: 1920, max: 3840 },
                  height: { ideal: 1080, max: 2160 },
                  frameRate: { ideal: 30, max: 60 },
                },
                audio: false,
                selfBrowserSurface: 'exclude',
                surfaceSwitching: 'include',
                preferCurrentTab: false,
              } as DisplayMediaStreamOptions)
        );
      } catch (firstErr) {
        const firstName = firstErr instanceof DOMException ? firstErr.name : '';
        if (
          firstName === 'AbortError' ||
          firstName === 'NotAllowedError' ||
          firstName === 'PermissionDeniedError'
        ) {
          throw firstErr;
        }
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      }
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        try {
          videoTrack.contentHint = 'detail';
        } catch {
          // Ignore unsupported contentHint
        }
      }
      return stream;
    } catch (err) {
      reportMediaFailure(err, 'screen');
      return null;
    }
  }, [reportMediaFailure]);

  const toggleScreenShare = useCallback(
    async (preCapturedStream?: MediaStream | null): Promise<boolean> => {
      if (isMonitor || mediaBusyRef.current === 'screen') return screenShareEnabledRef.current;
      mediaBusyRef.current = 'screen';
      setMediaBusy('screen');
      setError(null);
      setMediaPolicyBlocked(false);
      unlockMediaPlayback();
      try {
        if (screenShareEnabledRef.current && !preCapturedStream) {
          await stopScreenShare();
          return false;
        }

        if (
          providerRef.current === 'livekit' &&
          livekitRoomRef.current &&
          livekitRoomRef.current.state === ConnectionState.Connected
        ) {
          const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
          const isMobile = /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
          try {
            if (preCapturedStream) {
              const preTrack = preCapturedStream.getVideoTracks()[0];
              if (preTrack && preTrack.readyState === 'live') {
                await livekitRoomRef.current.localParticipant.publishTrack(preTrack, {
                  source: Track.Source.ScreenShare,
                });
              } else {
                await livekitRoomRef.current.localParticipant.setScreenShareEnabled(
                  true,
                  isMobile
                    ? { audio: false, resolution: { width: 1280, height: 720, frameRate: 15 } }
                    : {
                        contentHint: 'detail',
                        resolution: { width: 1920, height: 1080, frameRate: 30 },
                        selfBrowserSurface: 'exclude',
                        surfaceSwitching: 'include',
                        preferCurrentTab: false,
                      }
                );
              }
            } else {
              try {
                await livekitRoomRef.current.localParticipant.setScreenShareEnabled(
                  true,
                  isMobile
                    ? { audio: false, resolution: { width: 1280, height: 720, frameRate: 15 } }
                    : {
                        contentHint: 'detail',
                        resolution: { width: 1920, height: 1080, frameRate: 30 },
                        selfBrowserSurface: 'exclude',
                        surfaceSwitching: 'include',
                        preferCurrentTab: false,
                      }
                );
              } catch (firstLkErr) {
                const firstName = firstLkErr instanceof DOMException ? firstLkErr.name : '';
                if (
                  firstName === 'AbortError' ||
                  firstName === 'NotAllowedError' ||
                  firstName === 'PermissionDeniedError' ||
                  firstName === 'NotSupportedError'
                ) {
                  throw firstLkErr;
                }
                // Automatic minimal-constraint fallback (helps mobile Chromium devices)
                await livekitRoomRef.current.localParticipant.setScreenShareEnabled(true, {
                  audio: false,
                });
              }
            }
            setScreenShareEnabledSync(true);
            syncLiveKitLocalStreamsRef.current?.();
            syncActiveModesToServer(cameraEnabledRef.current, micEnabledRef.current, true);
            return true;
          } catch (err) {
            preCapturedStream?.getTracks().forEach((t) => t.stop());
            reportMediaFailure(err, 'screen');
            return false;
          }
        }

        const stream = preCapturedStream || (await captureScreenStream());
        if (!stream) {
          return false;
        }
        const videoTrack = stream.getVideoTracks()[0];
        if (!videoTrack || videoTrack.readyState === 'ended') {
          stream.getTracks().forEach((t) => t.stop());
          return false;
        }
        try {
          videoTrack.contentHint = 'detail';
        } catch {
          // Ignore unsupported contentHint
        }
        videoTrack.onended = () => {
          void stopScreenShare();
        };
        localScreenStreamRef.current = stream;
        setLocalScreenStream(stream);
        setScreenShareEnabledSync(true);
        syncActiveModesToServer(cameraEnabledRef.current, micEnabledRef.current, true);
        await renegotiateAllPeers();
        return true;
      } finally {
        mediaBusyRef.current = null;
        setMediaBusy(null);
      }
    },
    [
      captureScreenStream,
      isMonitor,
      renegotiateAllPeers,
      reportMediaFailure,
      setScreenShareEnabledSync,
      stopScreenShare,
      syncActiveModesToServer,
      unlockMediaPlayback,
    ]
  );

  const sendChatMessage = useCallback(
    async (
      text: string,
      audio?: { mimeType: string; dataUrl: string; durationSec?: number } | null
    ) => {
      const cleanText = text.trim();
      if (!sessionId || (!cleanText && !audio) || viewerRole === 'viewer_monitor') return;
      if (wsRef.current?.readyState === WebSocket.OPEN && !audio) {
        wsRef.current.send(JSON.stringify({ type: 'session:chat', content: cleanText }));
      } else if (wsRef.current?.readyState === WebSocket.OPEN && audio) {
        // Send audio via REST so large base64 clips never trip WS frame limits, and let server broadcast to all peers
        const res = await api.sendLiveSupportMessage(
          sessionId,
          { content: cleanText, audio },
          asRole
        );
        setMessages((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
        );
      } else {
        const res = await api.sendLiveSupportMessage(
          sessionId,
          { content: cleanText, audio: audio ?? undefined },
          asRole
        );
        setMessages((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
        );
      }
    },
    [asRole, sessionId, viewerRole]
  );

  const recordUploadedFile = useCallback(
    (file: LiveSessionFile, message?: LiveSessionMessage | null) => {
      setFiles((prev) => (prev.some((f) => f.id === file.id) ? prev : [file, ...prev]));
      if (message) {
        setMessages((prev) =>
          prev.some((m) => m.id === message.id) ? prev : [...prev, message]
        );
      }
    },
    []
  );

  useEffect(() => {
    const track = localScreenStream?.getVideoTracks()?.[0];
    if (!track) {
      setLocalScreenSurface(null);
      return;
    }
    const settings = typeof track.getSettings === 'function' ? track.getSettings() : {};
    const surf = (settings as { displaySurface?: string }).displaySurface;
    if (surf === 'browser' || surf === 'window' || surf === 'monitor') {
      setLocalScreenSurface(surf);
    } else {
      setLocalScreenSurface(null);
    }
  }, [localScreenStream]);

  // Same-browser cross-tab screen-share mirror guard via BroadcastChannel
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof BroadcastChannel === 'undefined' ||
      !sessionId ||
      !open
    ) {
      setSameDeviceScreenMirrorRisk(false);
      remoteMirrorWatchRef.current = null;
      return;
    }
    const channel = new BroadcastChannel('hb1_live_screen_guard');
    const myTabId = tabInstanceIdRef.current;

    const sendMyScreenStatus = (active: boolean) => {
      try {
        channel.postMessage({
          type: 'screen:status',
          sessionId,
          senderTabId: myTabId,
          active,
          surface: localScreenSurface,
          ts: Date.now(),
        });
      } catch {
        // Ignore BroadcastChannel send failure
      }
    };

    channel.onmessage = (ev) => {
      const data = ev.data;
      if (!data || data.type !== 'screen:status' || data.sessionId !== sessionId) return;
      if (data.senderTabId === myTabId) return;
      if (data.active) {
        const surf = typeof data.surface === 'string' ? data.surface : null;
        remoteMirrorWatchRef.current = { ts: Date.now(), surface: surf };
        // Sharing another browser tab never mirrors this tab; monitor/window/unknown in the same browser loops
        setSameDeviceScreenMirrorRisk(surf !== 'browser');
      } else {
        remoteMirrorWatchRef.current = null;
        setSameDeviceScreenMirrorRisk(false);
      }
    };

    const isSharingNow = Boolean(localScreenStream);
    sendMyScreenStatus(isSharingNow);

    const pulseTimer = window.setInterval(() => {
      if (isSharingNow) {
        sendMyScreenStatus(true);
      }
      const last = remoteMirrorWatchRef.current;
      if (last && Date.now() - last.ts > 4000) {
        remoteMirrorWatchRef.current = null;
        setSameDeviceScreenMirrorRisk(false);
      }
    }, 1500);

    return () => {
      window.clearInterval(pulseTimer);
      if (isSharingNow) {
        sendMyScreenStatus(false);
      }
      channel.close();
    };
  }, [localScreenStream, localScreenSurface, open, sessionId]);

  return {
    loading,
    error,
    setError,
    mediaPolicyBlocked,
    setMediaPolicyBlocked,
    wsConnected,
    myPeerId,
    viewerRole,
    isMonitor,
    mediaProvider,
    session,
    setSession,
    participants,
    connectedPeers,
    livekitRemotePeers,
    messages,
    files,
    events,
    studentCallResponse,
    micEnabled,
    cameraEnabled,
    screenShareEnabled,
    mediaBusy,
    localCameraStream,
    localScreenStream,
    localScreenSurface,
    sameDeviceScreenMirrorRisk,
    remoteMediaEntries,
    toggleMicrophone,
    toggleCamera,
    enableCallMedia,
    captureScreenStream,
    toggleScreenShare,
    sendChatMessage,
    recordUploadedFile,
    stopAllMedia,
    unlockMediaPlayback,
  };
}
