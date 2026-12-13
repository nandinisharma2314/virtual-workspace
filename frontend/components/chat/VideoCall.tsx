import type { CallOffer } from "@/lib/chatTypes";
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Socket } from 'socket.io-client';
import { Mic, MicOff, Video, VideoOff, PhoneOff, Maximize2, Minimize2, Users, MonitorUp, MessageSquare, Send, Paperclip, Lock, Unlock, Download, SlidersHorizontal, MonitorPlay } from 'lucide-react';
import Avatar from '@/components/Avatar';
import { API_URL, getAuthHeaders } from '@/lib/apis';
import { formatFileSize, openFile, uploadFile } from '@/lib/files';
import { toast, confirmDialog } from '@/lib/toast';

interface VideoCallProps {
  socket: Socket | null;
  /** Chat channel id, DM id or `meeting_<id>`; the server decides who may join. */
  channelId: string;
  /** Human-readable name shown in the call bar. */
  channelName?: string;
  currentUser: { id?: string | number; sub?: string | number; name?: string; avatar?: string | null } | null;
  onClose: () => void;
  /** Payload of the ring that was accepted, if any. Only an attached `offer` is used. */
  initialOffer?: CallOffer | null;
  channelMembers?: { id?: string | number; sub?: string | number; name?: string; avatar?: string | null }[];
}

interface InCallMessage {
  senderId: string;
  senderName: string;
  text?: string;
  /** A file uploaded to the call's conversation; only this reference is sent to the others. */
  file?: { fileId: number; name: string; size?: number; type?: string };
  sentAt?: string;
  timestamp?: string;
}

const defaultIceConfiguration: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

const formatClock = (date: Date) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function VideoCall({ socket, channelId, channelName, currentUser, onClose, initialOffer, channelMembers = [] }: VideoCallProps) {
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isExpanded, setIsExpanded] = useState(true);
  const [activeTab, setActiveTab] = useState<'video' | 'participants' | 'chat' | 'effects'>('video');
  const [activeEffect, setActiveEffect] = useState<'none' | 'blur'>('none');
  const [callError, setCallError] = useState<{ title: string; message: string } | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [currentTime, setCurrentTime] = useState(() => formatClock(new Date()));
  const [participantNames, setParticipantNames] = useState<Record<string, string>>({});
  const rtcConfigRef = useRef<RTCConfiguration>(defaultIceConfiguration);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(formatClock(new Date())), 60000);
    return () => clearInterval(timer);
  }, []);

  // Chat state
  const [chatMessages, setChatMessages] = useState<InCallMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [isChatLocked, setIsChatLocked] = useState(false);
  const [isSharingFile, setIsSharingFile] = useState(false);
  // The signalling connection dropped; the call rejoins when it comes back.
  const [isReconnecting, setIsReconnecting] = useState(false);
  const currentUserId = String(currentUser?.id ?? currentUser?.sub ?? '');
  const currentUserName = currentUser?.name || 'You';
  const chatEndRef = useRef<HTMLDivElement>(null);

  // The call is set up once per conversation; callbacks and the accepted ring are read through
  // refs so that parent re-renders never tear the call down.
  const onCloseRef = useRef(onClose);
  const initialOfferRef = useRef(initialOffer);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const [remoteStreams, setRemoteStreams] = useState<Map<string, MediaStream>>(new Map());
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  // ICE candidates that arrived before the peer's session description.
  const pendingCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  // Camera (or blurred canvas) track currently sent to peers when not presenting.
  const outgoingVideoTrackRef = useRef<MediaStreamTrack | null>(null);

  // Background Blur Refs
  const rawVideoRef = useRef<HTMLVideoElement>(null);
  const processedCanvasRef = useRef<HTMLCanvasElement>(null);
  const screenSharePending = useRef(false);

  const addRemoteStream = useCallback((id: string, stream: MediaStream) => {
    setRemoteStreams(prev => {
      const next = new Map(prev);
      next.set(id, stream);
      return next;
    });
  }, []);

  const removeRemoteStream = useCallback((id: string) => {
    setRemoteStreams(prev => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const rememberName = useCallback((id: string, name?: string) => {
    if (!name) return;
    setParticipantNames(prev => (prev[id] === name ? prev : { ...prev, [id]: name }));
  }, []);

  const closePeer = useCallback((peerId: string) => {
    peersRef.current.get(peerId)?.close();
    peersRef.current.delete(peerId);
    pendingCandidatesRef.current.delete(peerId);
    removeRemoteStream(peerId);
  }, [removeRemoteStream]);

  const createPeerConnection = useCallback((targetId: string) => {
    if (!socket) return null;
    closePeer(targetId);

    const pc = new RTCPeerConnection(rtcConfigRef.current);
    peersRef.current.set(targetId, pc);

    const stream = localStreamRef.current;
    if (stream) {
      stream.getAudioTracks().forEach(track => pc.addTrack(track, stream));
      // New participants see the shared screen (or the blurred camera) right away.
      const videoTrack = screenTrackRef.current ?? outgoingVideoTrackRef.current ?? stream.getVideoTracks()[0];
      if (videoTrack) pc.addTrack(videoTrack, stream);
    }

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        addRemoteStream(targetId, event.streams[0]);
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit('webrtc_ice_candidate', { channelId, candidate: event.candidate.toJSON(), targetId });
      }
    };

    pc.onconnectionstatechange = () => {
      // "disconnected" is often temporary; only give up on the peer when the connection failed.
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (peersRef.current.get(targetId) === pc) closePeer(targetId);
      }
    };

    return pc;
  }, [socket, channelId, addRemoteStream, closePeer]);

  const flushCandidates = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const queued = pendingCandidatesRef.current.get(peerId) ?? [];
    pendingCandidatesRef.current.delete(peerId);
    for (const candidate of queued) {
      await pc.addIceCandidate(candidate).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    if (!socket || !currentUserId) return;
    let cancelled = false;

    const loadIceServers = async () => {
      try {
        const res = await fetch(`${API_URL}/chat/ice-servers`, { headers: getAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          if (data?.iceServers?.length > 0) rtcConfigRef.current = data;
        }
      } catch (err) {
        console.warn("Using fallback STUN ICE servers:", err);
      }
    };

    const isDeviceError = (error: unknown) =>
      error instanceof Error &&
      ['NotFoundError', 'NotReadableError', 'OverconstrainedError'].includes(error.name);

    const getMedia = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setIsVideoOff(true);
        setIsMuted(true);
        toast.info('Camera and microphone are unavailable. Joined in listen-only mode.');
        return new MediaStream();
      }
      try {
        return await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      } catch (error) {
        if (!isDeviceError(error)) throw error;
      }
      // No camera (or it is busy): try microphone only.
      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
        setIsVideoOff(true);
        return audioOnly;
      } catch (error) {
        if (!isDeviceError(error)) throw error;
      }
      // No microphone: try camera only.
      try {
        const videoOnly = await navigator.mediaDevices.getUserMedia({ video: true });
        setIsMuted(true);
        return videoOnly;
      } catch (error) {
        if (!isDeviceError(error)) throw error;
      }
      // Neither camera nor microphone found: join in listen-only mode.
      setIsVideoOff(true);
      setIsMuted(true);
      toast.info('No camera or microphone found. Joined in listen-only mode.');
      return new MediaStream();
    };

    const joinCall = async () => {
      const result = await socket.emitWithAck('join_video_call', { channelId });
      if (cancelled) return;
      if (result && result.ok === false) {
        setCallError({ title: "Can't join this call", message: result.error || 'You do not have access to this call.' });
        return;
      }
      setIsHost(Boolean(result?.isHost));
    };

    const startCall = async () => {
      try {
        await loadIceServers();
        const stream = await getMedia();
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        localStreamRef.current = stream;
        outgoingVideoTrackRef.current = stream.getVideoTracks()[0] ?? null;
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;

        // Existing participants answer our announcement with offers.
        await joinCall();

        // Rings normally carry no offer; only answer one if it was attached.
        const ring = initialOfferRef.current;
        if (ring?.offer && ring.senderId && !cancelled) {
          const peerId = String(ring.senderId);
          const pc = createPeerConnection(peerId);
          if (pc) {
            await pc.setRemoteDescription(ring.offer);
            await flushCandidates(peerId, pc);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socket.emit('webrtc_answer', { channelId, answer, targetId: peerId });
          }
        }
      } catch (error) {
        const err = error instanceof Error ? error : undefined;
        if (cancelled) return;
        if (err?.name === 'NotAllowedError' || err?.message?.includes('Permission')) {
          setCallError({
            title: 'Permission denied',
            message: 'Camera and microphone access were denied. Allow them in your browser settings to join the call.',
          });
        } else if (isDeviceError(err)) {
          setCallError({
            title: 'No media device found',
            message: 'No working camera or microphone was found on this device.',
          });
        } else {
          console.error("Error starting the call", err);
          setCallError({ title: "Couldn't start the call", message: err?.message || 'Please try again.' });
        }
      }
    };

    startCall();

    const handleUserJoined = async (payload: { senderId: string; senderName?: string }) => {
      const peerId = String(payload.senderId);
      if (peerId === currentUserId || !localStreamRef.current) return;
      rememberName(peerId, payload.senderName);
      try {
        // A participant who (re)joins gets a fresh connection.
        const pc = createPeerConnection(peerId);
        if (!pc) return;
        if (!pc.getSenders().some(s => s.track?.kind === 'audio')) {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        }
        if (!pc.getSenders().some(s => s.track?.kind === 'video')) {
          pc.addTransceiver('video', { direction: 'recvonly' });
        }
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('webrtc_offer', { channelId, offer, targetId: peerId, senderName: '' });
      } catch (err) {
        console.error('Failed to call participant', err);
      }
    };

    const handleOffer = async (payload: { offer: RTCSessionDescriptionInit; senderId: string; senderName?: string; targetId: string }) => {
      if (String(payload.targetId) !== currentUserId) return;
      const peerId = String(payload.senderId);
      rememberName(peerId, payload.senderName);
      try {
        const pc = createPeerConnection(peerId);
        if (!pc) return;
        await pc.setRemoteDescription(payload.offer);
        await flushCandidates(peerId, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('webrtc_answer', { channelId, answer, targetId: peerId });
      } catch (err) {
        console.error('Failed to answer participant', err);
      }
    };

    const handleAnswer = async (payload: { answer: RTCSessionDescriptionInit; senderId: string; targetId: string }) => {
      if (String(payload.targetId) !== currentUserId) return;
      const peerId = String(payload.senderId);
      const pc = peersRef.current.get(peerId);
      if (!pc || pc.signalingState !== 'have-local-offer') return;
      try {
        await pc.setRemoteDescription(payload.answer);
        await flushCandidates(peerId, pc);
      } catch (err) {
        console.error('Failed to connect participant', err);
      }
    };

    const handleIceCandidate = async (payload: { candidate: RTCIceCandidateInit; senderId: string; targetId: string }) => {
      if (String(payload.targetId) !== currentUserId || !payload.candidate) return;
      const peerId = String(payload.senderId);
      const pc = peersRef.current.get(peerId);
      if (!pc || !pc.remoteDescription) {
        const queue = pendingCandidatesRef.current.get(peerId) ?? [];
        queue.push(payload.candidate);
        pendingCandidatesRef.current.set(peerId, queue);
        return;
      }
      await pc.addIceCandidate(payload.candidate).catch(() => undefined);
    };

    const handleUserLeft = (payload: { senderId: string }) => {
      closePeer(String(payload.senderId));
    };

    const handleMeetingEnded = (payload: { senderId?: string }) => {
      if (String(payload?.senderId) !== currentUserId) {
        toast.info('The host ended the call for everyone.');
        onCloseRef.current();
      }
    };

    const handleMuteAll = (payload: { senderId?: string }) => {
      if (String(payload?.senderId) === currentUserId || !localStreamRef.current) return;
      localStreamRef.current.getAudioTracks().forEach(track => {
        track.enabled = false;
      });
      setIsMuted(true);
      toast.info('The host muted everyone.');
    };

    const handleInCallMessage = (payload: InCallMessage) => {
      setChatMessages(prev => [...prev, payload]);
    };

    const handleInCallFile = (payload: InCallMessage) => {
      if (!payload.file || !Number.isInteger(payload.file.fileId)) return;
      setChatMessages(prev => [...prev, payload]);
    };

    const handleToggleChat = (payload: { isEnabled: boolean }) => {
      setIsChatLocked(!payload.isEnabled);
    };

    const handleDisconnect = () => setIsReconnecting(true);

    // After a reconnect the server no longer has us in the call room: rejoin with fresh peers.
    const handleReconnect = () => {
      setIsReconnecting(false);
      if (!localStreamRef.current) return;
      Array.from(peersRef.current.keys()).forEach(closePeer);
      joinCall().catch(() => undefined);
    };

    socket.on('connect', handleReconnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('join_video_call', handleUserJoined);
    socket.on('webrtc_offer', handleOffer);
    socket.on('webrtc_answer', handleAnswer);
    socket.on('webrtc_ice_candidate', handleIceCandidate);
    socket.on('user_left_call', handleUserLeft);
    socket.on('meeting_ended', handleMeetingEnded);
    socket.on('mute_all_participants', handleMuteAll);
    socket.on('in_call_message', handleInCallMessage);
    socket.on('in_call_file', handleInCallFile);
    socket.on('toggle_in_call_chat', handleToggleChat);

    const peers = peersRef.current;
    const pendingCandidates = pendingCandidatesRef.current;
    return () => {
      cancelled = true;
      socket.emit('leave_video_call', { channelId });

      socket.off('connect', handleReconnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('join_video_call', handleUserJoined);
      socket.off('webrtc_offer', handleOffer);
      socket.off('webrtc_answer', handleAnswer);
      socket.off('webrtc_ice_candidate', handleIceCandidate);
      socket.off('user_left_call', handleUserLeft);
      socket.off('meeting_ended', handleMeetingEnded);
      socket.off('mute_all_participants', handleMuteAll);
      socket.off('in_call_message', handleInCallMessage);
      socket.off('in_call_file', handleInCallFile);
      socket.off('toggle_in_call_chat', handleToggleChat);

      localStreamRef.current?.getTracks().forEach(track => track.stop());
      localStreamRef.current = null;
      screenTrackRef.current?.stop();
      screenTrackRef.current = null;
      peers.forEach(pc => pc.close());
      peers.clear();
      pendingCandidates.clear();
    };
  }, [socket, channelId, currentUserId, createPeerConnection, closePeer, flushCandidates, rememberName]);

  const toggleMute = () => {
    const tracks = localStreamRef.current?.getAudioTracks() ?? [];
    if (tracks.length === 0) {
      toast.info('No microphone is available.');
      return;
    }
    tracks.forEach(track => {
      track.enabled = isMuted;
    });
    setIsMuted(!isMuted);
  };

  const toggleVideo = () => {
    const tracks = localStreamRef.current?.getVideoTracks() ?? [];
    if (tracks.length === 0) {
      toast.info('No camera is available.');
      return;
    }
    tracks.forEach(track => {
      track.enabled = isVideoOff;
    });
    setIsVideoOff(!isVideoOff);
  };

  const sendVideoTrack = (track: MediaStreamTrack | null) => {
    if (!track) return;
    peersRef.current.forEach(pc => {
      const sender = pc.getSenders().find(s => s.track?.kind === 'video');
      if (sender) sender.replaceTrack(track).catch(() => undefined);
    });
  };

  // Stopping is also triggered by the browser's own "Stop sharing" button, so it must not
  // depend on component state; restoring the camera happens in the effect below.
  const stopScreenShare = useCallback(() => {
    if (screenTrackRef.current) {
      screenTrackRef.current.onended = null;
      screenTrackRef.current.stop();
      screenTrackRef.current = null;
    }
    setIsScreenSharing(false);
  }, []);

  const startScreenShare = async () => {
    const localStream = localStreamRef.current;
    if (!localStream || screenSharePending.current) return;
    screenSharePending.current = true;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      if (localStreamRef.current !== localStream) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const screenTrack = stream.getVideoTracks()[0];
      if (!screenTrack) return;
      screenTrackRef.current = screenTrack;
      screenTrack.onended = stopScreenShare;
      sendVideoTrack(screenTrack);
      setIsScreenSharing(true);
    } catch (e) {
      if (!(e instanceof Error) || e.name !== 'NotAllowedError') {
        console.error("Failed to share screen", e);
        toast.error("Screen sharing isn't available.");
      }
    } finally {
      screenSharePending.current = false;
    }
  };

  useEffect(() => {
    if (activeTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages, activeTab]);

  useEffect(() => {
    if (activeEffect !== "blur") return;
    let disposed = false;
    let animationFrame = 0;
    let model: Awaited<ReturnType<typeof import("@tensorflow-models/body-pix").load>> | undefined;
    let frameInProgress = false;

    const loadModel = async () => {
      const [bodyPix, tf] = await Promise.all([
        import("@tensorflow-models/body-pix"),
        import("@tensorflow/tfjs-core"),
        import("@tensorflow/tfjs-backend-webgl"),
      ]);
      await tf.ready();
      if (disposed) return;
      model = await bodyPix.load();
      if (disposed) {
        model.dispose();
        return;
      }
      const segmenter = model;

      const drawFrame = async () => {
        const video = rawVideoRef.current;
        const canvas = processedCanvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (video && canvas && ctx && video.readyState >= 2) {
          if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
          }
          frameInProgress = true;
          try {
            const segmentation = await segmenter.segmentPerson(video);
            if (!disposed) bodyPix.drawBokehEffect(canvas, video, segmentation, 12, 5, false);
          } catch {
            if (!disposed) ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          } finally {
            frameInProgress = false;
            if (disposed) segmenter.dispose();
          }
        }
        if (!disposed) animationFrame = requestAnimationFrame(drawFrame);
      };
      animationFrame = requestAnimationFrame(drawFrame);
    };

    void loadModel().catch((error) => {
      if (disposed) return;
      console.error("Failed to load segmenter", error);
      toast.error("Background blur couldn't be loaded.");
    });
    return () => {
      disposed = true;
      cancelAnimationFrame(animationFrame);
      if (!frameInProgress) model?.dispose();
    };
  }, [activeEffect]);

  // Chooses the outgoing camera track (plain or blurred) and restores it after presenting.
  useEffect(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const cameraTrack = stream.getVideoTracks()[0];
    if (!cameraTrack) return;

    let trackToSend: MediaStreamTrack = cameraTrack;
    let canvasStream: MediaStream | undefined;
    if (activeEffect === 'blur' && processedCanvasRef.current) {
      canvasStream = processedCanvasRef.current.captureStream(30);
      trackToSend = canvasStream.getVideoTracks()[0] ?? cameraTrack;
      if (rawVideoRef.current && rawVideoRef.current.srcObject !== stream) {
        rawVideoRef.current.srcObject = stream;
      }
    }
    outgoingVideoTrackRef.current = trackToSend;

    if (localVideoRef.current) {
      localVideoRef.current.srcObject = new MediaStream([trackToSend]);
    }
    if (!isScreenSharing) sendVideoTrack(trackToSend);
    return () => canvasStream?.getTracks().forEach((track) => track.stop());
  }, [activeEffect, isScreenSharing]);

  const sendChatMessage = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!chatInput.trim() || !socket || (isChatLocked && !isHost)) return;

    const sentAt = new Date().toISOString();
    socket.emit('in_call_message', { channelId, text: chatInput, sentAt, timestamp: formatClock(new Date()) });
    setChatMessages(prev => [...prev, { senderId: currentUserId, senderName: currentUserName, text: chatInput, sentAt }]);
    setChatInput("");
  };

  // Files are uploaded like any attachment (same size and type rules), then announced.
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !socket || (isChatLocked && !isHost)) return;
    setIsSharingFile(true);
    try {
      const record = await uploadFile(file, { channelId });
      const sentAt = new Date().toISOString();
      const filePayload = { fileId: record.id, name: record.name, size: record.size ?? file.size, type: record.type ?? file.type };
      socket.emit('in_call_file', { channelId, file: filePayload, sentAt, timestamp: formatClock(new Date()) });
      setChatMessages(prev => [...prev, { senderId: currentUserId, senderName: currentUserName, file: filePayload, sentAt }]);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'The file could not be shared.');
    } finally {
      setIsSharingFile(false);
    }
  };

  const downloadSharedFile = async (fileId: number) => {
    const error = await openFile(fileId);
    if (error) toast.error(error);
  };

  const runHostAction = async (event: string, payload: Record<string, unknown>) => {
    if (!socket) return false;
    const result = await socket.emitWithAck(event, { channelId, ...payload });
    if (result && result.ok === false) {
      toast.error(result.error || 'Only the host can do that.');
      return false;
    }
    return true;
  };

  const toggleChatLock = async () => {
    if (!isHost) return;
    const locked = !isChatLocked;
    if (await runHostAction('toggle_in_call_chat', { isEnabled: !locked })) {
      setIsChatLocked(locked);
    }
  };

  const inviteUser = (userId: string) => {
    socket?.emit('invite_video_call', { channelId, targetId: String(userId), channelName });
    toast.success('Invitation sent');
  };

  const endMeetingForAll = () => {
    if (!isHost) return;
    confirmDialog({
      title: 'End call for everyone',
      message: 'Everyone will be removed from the call.',
      variant: 'danger',
      confirmText: 'End call',
      onConfirm: async () => {
        if (await runHostAction('end_meeting_call', {})) onClose();
      },
    });
  };

  const muteAllParticipants = async () => {
    if (!isHost) return;
    if (await runHostAction('mute_all_participants', {})) toast.success('Everyone else was muted.');
  };

  const nameOf = (id: string) =>
    participantNames[id] ||
    channelMembers?.find(m => String(m.id ?? m.sub) === String(id))?.name ||
    'Participant';

  if (callError) {
    return (
      <div className="fixed inset-0 z-50 bg-gray-900/95 flex items-center justify-center backdrop-blur-sm p-4">
        <div className="w-full max-w-md bg-gray-900 border border-gray-700 rounded-3xl text-white p-8 text-center shadow-2xl">
          <div className="w-20 h-20 rounded-full bg-red-500/20 text-red-500 flex items-center justify-center mx-auto mb-6">
             <VideoOff size={40} />
          </div>
          <h3 className="text-xl font-bold mb-3">{callError.title}</h3>
          <p className="text-sm text-gray-400 mb-8">
            {callError.message}
          </p>
          <button onClick={onClose} className="px-8 py-3 rounded-xl bg-gray-800 text-white font-bold hover:bg-gray-700 transition-colors">
            Return
          </button>
        </div>
      </div>
    );
  }

  // Calculate grid columns based on number of participants (including local)
  const totalParticipants = remoteStreams.size + 1;
  const gridCols = totalParticipants === 1 ? 'grid-cols-1' :
                   totalParticipants === 2 ? 'grid-cols-1 sm:grid-cols-2' :
                   totalParticipants <= 4 ? 'grid-cols-2' :
                   totalParticipants <= 9 ? 'grid-cols-3' : 'grid-cols-4';

  const containerClasses = isExpanded
    ? "fixed inset-0 z-50 bg-[#202124] flex flex-col"
    : "fixed bottom-6 right-6 w-[340px] max-w-[calc(100vw-2rem)] h-[220px] bg-gray-900 rounded-2xl shadow-2xl overflow-hidden z-50 border border-gray-800 flex flex-col transition-all duration-300";

  const callTitle = channelName || 'Call';

  return (
    <div className={containerClasses}>
      {isReconnecting && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[60] rounded-full bg-amber-500 px-4 py-1.5 text-xs font-bold text-white shadow-lg" role="status">
          Connection lost. Reconnecting…
        </div>
      )}
      {/* Main Content Area */}
      <div className={`flex-1 flex overflow-hidden relative ${isExpanded ? 'p-4 pb-0 gap-4' : ''}`}>

        {/* Video Area */}
        <div className={`flex-1 relative bg-[#3C4043] rounded-xl overflow-hidden flex flex-col ${isExpanded && activeTab !== 'video' ? 'hidden md:flex' : 'flex'}`}>

          {isScreenSharing ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center relative">
               <MonitorPlay size={64} className="text-gray-400 mb-6" />
               <h2 className="text-2xl font-medium text-white mb-2">You are presenting</h2>
               <p className="text-gray-400 max-w-md text-sm mb-6">
                 To avoid an infinity mirror, don&apos;t share your entire screen or browser window. Share just a tab or a different window instead.
               </p>
               <button onClick={stopScreenShare} className="px-6 py-2.5 rounded-full border border-gray-600 text-white font-medium hover:bg-gray-800 transition-colors">
                 Stop presenting
               </button>

               {/* Picture in Picture overlay when screen sharing */}
               <div className="absolute bottom-4 right-4 hidden sm:flex gap-4">
                 <div className="w-64 aspect-video bg-gray-900 rounded-xl overflow-hidden border border-gray-700 shadow-2xl relative">
                   <video ref={localVideoRef} autoPlay playsInline muted className={`w-full h-full object-cover scale-x-[-1] ${isVideoOff ? 'opacity-0' : 'opacity-100'}`} />
                   {isVideoOff && (
                     <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-800">
                       <Avatar person={currentUserName} name={currentUserName} avatar={currentUser?.avatar} size={48} />
                     </div>
                   )}
                   <div className="absolute bottom-2 left-2 bg-black/60 px-2 py-0.5 rounded text-white text-[10px]">You</div>
                 </div>

                 {Array.from(remoteStreams.entries()).slice(0, 2).map(([id, stream]) => (
                   <div key={id} className="w-64 aspect-video bg-gray-900 rounded-xl overflow-hidden border border-gray-700 shadow-2xl relative">
                     <RemoteVideo stream={stream} name={nameOf(id)} isPip />
                   </div>
                 ))}
               </div>
            </div>
          ) : (
            <div className={`flex-1 p-2 md:p-4 grid gap-2 md:gap-4 ${gridCols} content-center overflow-y-auto`}>
              {/* Local Video */}
              <div className="relative bg-gray-900 rounded-2xl overflow-hidden border border-gray-800 shadow-lg aspect-video flex items-center justify-center min-h-[150px]">
                {/* Hidden raw video and canvas for blur processing */}
                <video ref={rawVideoRef} autoPlay playsInline muted className="hidden" />
                <canvas ref={processedCanvasRef} className="hidden" />

                <video
                  ref={localVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover scale-x-[-1] ${isVideoOff ? 'opacity-0' : 'opacity-100'}`}
                />
                {isVideoOff && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-800">
                    <Avatar person={currentUserName} name={currentUserName} avatar={currentUser?.avatar} size={64} />
                  </div>
                )}
                <div className="absolute bottom-3 left-3 bg-black/60 backdrop-blur-md px-3 py-1 rounded-lg text-white text-xs font-bold flex items-center gap-2">
                  You {isMuted && <MicOff size={12} className="text-red-400" />}
                </div>
              </div>

              {/* Remote Videos */}
              {Array.from(remoteStreams.entries()).map(([id, stream]) => (
                <RemoteVideo key={id} stream={stream} name={nameOf(id)} />
              ))}
            </div>
          )}

          {/* Compact controls while minimized */}
          {!isExpanded && (
            <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 bg-gradient-to-t from-black/80 to-transparent p-2">
              <button
                onClick={toggleMute}
                aria-label={isMuted ? 'Unmute' : 'Mute'}
                className={`p-2 rounded-full ${isMuted ? 'bg-[#EA4335] text-white' : 'bg-[#3C4043] text-white'}`}
              >
                {isMuted ? <MicOff size={16} /> : <Mic size={16} />}
              </button>
              <button
                onClick={() => setIsExpanded(true)}
                aria-label="Expand call"
                className="p-2 rounded-full bg-[#3C4043] text-white"
              >
                <Maximize2 size={16} />
              </button>
              <button onClick={onClose} aria-label="Leave call" className="px-3 py-2 rounded-full bg-[#EA4335] text-white">
                <PhoneOff size={16} />
              </button>
            </div>
          )}
        </div>

      {/* Right Sidebar (Participants / Invites) */}
      {isExpanded && activeTab === 'participants' && (
        <div className="w-full md:w-[360px] bg-white rounded-xl overflow-hidden flex flex-col z-30 shadow-lg absolute inset-0 md:relative">
          <div className="p-4 border-b border-gray-200/80 flex items-center justify-between bg-white">
            <h3 className="font-extrabold text-gray-900 flex items-center gap-2">
              <Users size={18} className="text-indigo-600" />
              Participants
            </h3>
            <button onClick={() => setActiveTab('video')} className="md:hidden p-1.5 text-gray-500 hover:bg-gray-100 rounded-lg" aria-label="Back to video">
              <Maximize2 size={16} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-6">
            <div>
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider">In Call ({remoteStreams.size + 1})</h4>
              </div>
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <Avatar person={currentUserName} name={currentUserName} avatar={currentUser?.avatar} size={32} />
                  <div className="flex-1">
                    <p className="text-sm font-bold text-gray-900">{currentUserName} <span className="text-gray-400 font-normal">(You{isHost ? ' • Host' : ''})</span></p>
                  </div>
                </div>
                {Array.from(remoteStreams.keys()).map(id => (
                  <div key={id} className="flex items-center gap-3">
                    <Avatar person={nameOf(id)} name={nameOf(id)} size={32} />
                    <div className="flex-1">
                      <p className="text-sm font-bold text-gray-900">{nameOf(id)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {isHost && (
              <div className="p-3 bg-red-50/70 border border-red-100 rounded-xl space-y-2">
                <h4 className="text-[11px] font-bold text-red-800 uppercase tracking-wider">Host Controls</h4>
                <div className="flex gap-2">
                  <button
                    onClick={muteAllParticipants}
                    disabled={remoteStreams.size === 0}
                    className="flex-1 py-1.5 px-2 bg-white hover:bg-gray-50 disabled:opacity-50 border border-red-200 text-red-700 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5"
                  >
                    <MicOff size={13} /> Mute All
                  </button>
                  <button
                    onClick={endMeetingForAll}
                    className="flex-1 py-1.5 px-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 shadow-sm"
                  >
                    <PhoneOff size={13} /> End for All
                  </button>
                </div>
              </div>
            )}

            {channelMembers && channelMembers.length > 0 && (
              <div>
                <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3 mt-4">Invite to Call</h4>
                <div className="space-y-3">
                  {channelMembers.filter(m => String(m.id ?? m.sub) !== currentUserId && !remoteStreams.has(String(m.id ?? m.sub))).map((member, index) => (
                    <div key={member.id || `member-invite-${index}`} className="flex items-center justify-between group">
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar person={member.name} name={member.name} avatar={member.avatar} size={32} />
                        <p className="text-sm font-bold text-gray-700 group-hover:text-gray-900 truncate">{member.name}</p>
                      </div>
                      <button
                        onClick={() => {
                          const id = member.id ?? member.sub;
                          if (id != null) inviteUser(String(id));
                        }}
                        className="px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-600 hover:bg-indigo-600 hover:text-white transition-colors text-xs font-bold border border-indigo-100 hover:border-indigo-600 shadow-sm"
                      >
                        Ring
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* In-Call Chat Sidebar */}
      {isExpanded && activeTab === 'chat' && (
        <div className="w-full md:w-[360px] bg-white rounded-xl overflow-hidden flex flex-col z-30 shadow-lg absolute inset-0 md:relative">
          <div className="p-4 border-b border-gray-200 flex items-center justify-between bg-white">
            <h3 className="font-extrabold text-gray-900 flex items-center gap-2">
              <MessageSquare size={18} className="text-indigo-600" />
              In-Call Chat
            </h3>
            <div className="flex gap-2 items-center">
              {isHost && (
                <button
                  onClick={toggleChatLock}
                  className={`p-1.5 rounded-md text-xs font-bold flex items-center gap-1 transition-colors ${
                    isChatLocked ? 'bg-red-50 text-red-600 hover:bg-red-100' : 'bg-green-50 text-green-600 hover:bg-green-100'
                  }`}
                  title={isChatLocked ? "Unlock chat" : "Lock chat for participants"}
                >
                  {isChatLocked ? <Lock size={14} /> : <Unlock size={14} />}
                </button>
              )}
              <button onClick={() => setActiveTab('video')} className="p-1.5 text-gray-500 hover:bg-gray-100 rounded-lg" aria-label="Back to video">
                <Maximize2 size={16} />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-gray-50/50">
            {chatMessages.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center px-4 opacity-50">
                <MessageSquare size={32} className="mb-2" />
                <p className="text-sm font-medium">No messages yet.</p>
                <p className="text-xs mt-1">Chat history is lost when the call ends.</p>
              </div>
            ) : (
              chatMessages.map((msg, i) => {
                const isMine = String(msg.senderId) === currentUserId;
                const time = msg.sentAt ? formatClock(new Date(msg.sentAt)) : msg.timestamp;
                return (
                  <div key={i} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                    <span className="text-[10px] font-bold text-gray-400 mb-0.5 mx-1">{isMine ? 'You' : msg.senderName} • {time}</span>
                    {msg.file ? (
                      <div className={`p-2.5 rounded-xl border max-w-[85%] flex items-center gap-3 ${isMine ? 'bg-indigo-600 text-white border-indigo-700' : 'bg-white border-gray-200 text-gray-800'}`}>
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${isMine ? 'bg-indigo-500' : 'bg-gray-100 text-gray-500'}`}>
                          <Paperclip size={16} />
                        </div>
                        <div className="min-w-0 overflow-hidden">
                          <p className="text-xs font-bold truncate">{msg.file.name}</p>
                          <p className={`text-[10px] ${isMine ? 'text-indigo-200' : 'text-gray-400'}`}>{formatFileSize(msg.file.size)}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => msg.file && downloadSharedFile(msg.file.fileId)}
                          className="p-1.5 hover:bg-black/10 rounded-md shrink-0 ml-1"
                          aria-label={`Download ${msg.file.name}`}
                        >
                          <Download size={14} />
                        </button>
                      </div>
                    ) : (
                      <div className={`px-3 py-2 rounded-xl text-[13px] max-w-[85%] shadow-sm break-words ${
                        isMine ? 'bg-[#5E43FF] text-white rounded-tr-sm' : 'bg-white text-gray-800 border border-gray-200 rounded-tl-sm'
                      }`}>
                        {msg.text}
                      </div>
                    )}
                  </div>
                );
              })
            )}
            <div ref={chatEndRef} />
          </div>

          <div className="p-3 bg-white border-t border-gray-200">
            {isChatLocked && !isHost ? (
              <div className="w-full text-center p-2 rounded-lg bg-red-50 text-red-600 text-xs font-bold border border-red-100 flex items-center justify-center gap-2">
                <Lock size={14} /> The host has turned off chat.
              </div>
            ) : (
              <form onSubmit={sendChatMessage} className="flex items-center gap-2">
                <label
                  className={`p-2 rounded-lg transition-colors ${isSharingFile ? 'cursor-wait text-indigo-400 animate-pulse' : 'cursor-pointer text-gray-400 hover:text-indigo-600 hover:bg-indigo-50'}`}
                  title={isSharingFile ? 'Uploading…' : 'Share a file'}
                >
                  <Paperclip size={18} />
                  <input type="file" className="hidden" onChange={handleFileUpload} disabled={isSharingFile} />
                </label>
                <input
                  type="text"
                  placeholder="Type a message..."
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  className="flex-1 bg-gray-100 border-none rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 focus:bg-white transition-all outline-none"
                />
                <button
                  type="submit"
                  disabled={!chatInput.trim()}
                  aria-label="Send"
                  className="p-2 bg-[#5E43FF] text-white rounded-lg hover:bg-indigo-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  <Send size={16} />
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Effects Sidebar */}
      {isExpanded && activeTab === 'effects' && (
        <div className="w-full md:w-[360px] bg-white rounded-xl overflow-hidden flex flex-col z-30 shadow-lg absolute inset-0 md:relative">
          <div className="p-4 border-b border-gray-200/80 flex items-center justify-between bg-white">
            <h3 className="font-extrabold text-gray-900 flex items-center gap-2">
              <SlidersHorizontal size={18} className="text-indigo-600" />
              Backgrounds and effects
            </h3>
            <button onClick={() => setActiveTab('video')} className="p-1.5 text-gray-500 hover:bg-gray-100 rounded-lg" aria-label="Back to video">
              <Maximize2 size={16} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-6">
            <div>
              <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-4">Background</h4>
              <div className="grid grid-cols-2 gap-3">
                <button
                  onClick={() => setActiveEffect('none')}
                  className={`relative aspect-video rounded-xl border-2 overflow-hidden bg-gray-100 flex flex-col items-center justify-center transition-all ${
                    activeEffect === 'none' ? 'border-indigo-600 shadow-md ring-2 ring-indigo-200 ring-offset-1' : 'border-transparent hover:border-gray-300'
                  }`}
                >
                  <VideoOff size={24} className="text-gray-400 mb-1" />
                  <span className="text-[10px] font-bold text-gray-500">None</span>
                </button>
                <button
                  onClick={() => setActiveEffect('blur')}
                  className={`relative aspect-video rounded-xl border-2 overflow-hidden bg-indigo-50 flex flex-col items-center justify-center transition-all ${
                    activeEffect === 'blur' ? 'border-indigo-600 shadow-md ring-2 ring-indigo-200 ring-offset-1' : 'border-transparent hover:border-gray-300'
                  }`}
                >
                  <div className="absolute inset-0 bg-indigo-200/30 backdrop-blur-md"></div>
                  <Users size={24} className="text-indigo-600 mb-1 z-10" />
                  <span className="text-[10px] font-bold text-indigo-700 z-10">Blur</span>
                </button>
              </div>
            </div>

            <div className="p-4 bg-indigo-50 border border-indigo-100 rounded-xl mt-8">
               <p className="text-xs text-indigo-800 font-medium leading-relaxed flex items-start gap-2">
                 <SlidersHorizontal size={16} className="shrink-0 mt-0.5" />
                 Applying effects may impact performance. If your video stutters, try selecting &quot;None&quot;.
               </p>
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Full-width Bottom Control Bar */}
      {isExpanded && (
        <div className="min-h-[88px] flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3 bg-[#202124] shrink-0">

          {/* Left: Time and Name */}
          <div className="hidden md:flex items-center text-white/90 font-medium text-base truncate w-1/4 min-w-0">
            {currentTime} <span className="mx-2 px-2 text-white/30">|</span> <span className="truncate">{callTitle}</span>
          </div>

          {/* Center: Controls */}
          <div className="flex items-center gap-3 justify-center flex-1">
            <button
              onClick={toggleMute}
              title={isMuted ? 'Unmute' : 'Mute'}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className={`p-3 rounded-full transition-all shadow-sm ${
                isMuted ? 'bg-[#EA4335] text-white hover:bg-[#EA4335]/90' : 'bg-[#3C4043] text-white hover:bg-[#4a4e51]'
              }`}
            >
              {isMuted ? <MicOff size={20} /> : <Mic size={20} />}
            </button>

            <button
              onClick={toggleVideo}
              title={isVideoOff ? 'Turn camera on' : 'Turn camera off'}
              aria-label={isVideoOff ? 'Turn camera on' : 'Turn camera off'}
              className={`p-3 rounded-full transition-all shadow-sm ${
                isVideoOff ? 'bg-[#EA4335] text-white hover:bg-[#EA4335]/90' : 'bg-[#3C4043] text-white hover:bg-[#4a4e51]'
              }`}
            >
              {isVideoOff ? <VideoOff size={20} /> : <Video size={20} />}
            </button>

            <button
              onClick={isScreenSharing ? stopScreenShare : startScreenShare}
              title={isScreenSharing ? 'Stop presenting' : 'Present your screen'}
              aria-label={isScreenSharing ? 'Stop presenting' : 'Present your screen'}
              className={`p-3 rounded-full transition-all shadow-sm hidden sm:block ${
                isScreenSharing ? 'bg-[#A8C7FA] text-[#0B57D0]' : 'bg-[#3C4043] text-white hover:bg-[#4a4e51]'
              }`}
            >
              <MonitorUp size={20} />
            </button>

            <button
              onClick={() => setIsExpanded(false)}
              title="Minimize"
              aria-label="Minimize call"
              className="p-3 rounded-full bg-[#3C4043] text-white hover:bg-[#4a4e51] transition-all"
            >
              <Minimize2 size={20} />
            </button>

            <button
              onClick={onClose}
              className="px-5 py-3 ml-2 rounded-full bg-[#EA4335] text-white hover:bg-[#EA4335]/90 transition-all shadow-sm flex items-center"
              title="Leave call"
              aria-label="Leave call"
            >
              <PhoneOff size={20} />
            </button>

            {isHost && (
              <button
                onClick={endMeetingForAll}
                className="px-3.5 py-2.5 ml-1 rounded-full bg-red-950 text-red-200 border border-red-700/60 hover:bg-red-900 transition-all text-xs font-bold shadow-sm whitespace-nowrap"
                title="End the call for all participants"
              >
                End for all
              </button>
            )}
          </div>

          {/* Right: Participants, chat, effects */}
          <div className="flex items-center gap-2 justify-end md:w-1/4">
            <button
              onClick={() => setActiveTab(activeTab === 'participants' ? 'video' : 'participants')}
              title="Participants"
              aria-label="Participants"
              className={`p-2.5 rounded-full transition-colors ${activeTab === 'participants' ? 'bg-[#A8C7FA] text-[#0B57D0]' : 'text-white/80 hover:bg-[#3C4043]'}`}
            >
              <Users size={20} />
            </button>
            <button
              onClick={() => setActiveTab(activeTab === 'chat' ? 'video' : 'chat')}
              title="In-call chat"
              aria-label="In-call chat"
              className={`p-2.5 rounded-full transition-colors ${activeTab === 'chat' ? 'bg-[#A8C7FA] text-[#0B57D0]' : 'text-white/80 hover:bg-[#3C4043]'}`}
            >
              <MessageSquare size={20} />
            </button>
            <button
              onClick={() => setActiveTab(activeTab === 'effects' ? 'video' : 'effects')}
              title="Backgrounds and effects"
              aria-label="Backgrounds and effects"
              className={`p-2.5 rounded-full transition-colors hidden lg:block ${activeTab === 'effects' ? 'bg-[#A8C7FA] text-[#0B57D0]' : 'text-white/80 hover:bg-[#3C4043]'}`}
            >
              <SlidersHorizontal size={20} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Sub-component to manage remote video element
function RemoteVideo({ stream, name, isPip = false }: { stream: MediaStream; name: string; isPip?: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  if (isPip) {
    return (
      <>
        <video ref={videoRef} autoPlay playsInline className="w-full h-full object-cover" />
        <div className="absolute bottom-2 left-2 bg-black/60 px-2 py-0.5 rounded text-white text-[10px]">{name}</div>
      </>
    );
  }

  return (
    <div className="relative bg-gray-900 rounded-xl overflow-hidden border border-gray-800 shadow-lg aspect-video flex items-center justify-center min-h-[150px]">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        className="w-full h-full object-cover"
      />
      <div className="absolute bottom-3 left-3 bg-black/60 backdrop-blur-md px-3 py-1 rounded-lg text-white text-xs font-medium">
        {name}
      </div>
    </div>
  );
}
