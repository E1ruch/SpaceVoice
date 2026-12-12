import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:livekit_client/livekit_client.dart' as lk;

import 'api.dart';
import 'models.dart';

class VoiceController extends ChangeNotifier {
  VoiceController(this.api);

  final SpaceVoiceApi api;
  lk.Room? _room;
  Channel? channel;
  bool connecting = false;
  bool changingMic = false;
  bool _closed = false;
  String? error;

  bool get connected => _room?.connectionState == lk.ConnectionState.connected;
  bool get reconnecting =>
      _room?.connectionState == lk.ConnectionState.reconnecting;
  bool get microphone =>
      _room?.localParticipant?.isMicrophoneEnabled() ?? false;
  bool get needsAudio => _room?.canPlaybackAudio == false;

  List<lk.Participant> get participants {
    final room = _room;
    if (room == null) return const [];
    return [?room.localParticipant, ...room.remoteParticipants.values];
  }

  Future<void> join(Channel selected) async {
    if (connecting || channel?.id == selected.id) return;
    connecting = true;
    error = null;
    notifyListeners();
    lk.Room? pending;
    try {
      await _releaseCurrent();
      if (_closed) return;
      channel = selected;
      notifyListeners();
      final credentials = await api.voiceToken(selected.id);
      if (_closed) return;
      pending = lk.Room();
      await pending.connect(credentials.url, credentials.token);
      if (_closed) return;
      _room = pending;
      _room!.addListener(_roomChanged);
      pending = null;
    } catch (failure) {
      channel = null;
      error = failure is ApiException
          ? failure.label
          : 'Не удалось подключиться к голосовой комнате.';
    } finally {
      if (pending != null) unawaited(_release(pending));
      connecting = false;
      if (!_closed) notifyListeners();
    }
  }

  Future<void> toggleMicrophone() async {
    final participant = _room?.localParticipant;
    if (participant == null || !connected || changingMic) return;
    changingMic = true;
    error = null;
    notifyListeners();
    try {
      await participant.setMicrophoneEnabled(!microphone);
    } catch (_) {
      error = 'Микрофон недоступен. Проверьте разрешение на запись звука.';
    } finally {
      changingMic = false;
      if (!_closed) notifyListeners();
    }
  }

  Future<void> enableAudio() async {
    try {
      await _room?.startAudio();
    } catch (_) {
      error = 'Не удалось включить воспроизведение звука.';
    }
    if (!_closed) notifyListeners();
  }

  Future<void> leave() async {
    if (connecting) return;
    error = null;
    final released = _releaseCurrent();
    notifyListeners();
    await released;
  }

  void _roomChanged() {
    if (_closed) return;
    if (_room?.connectionState == lk.ConnectionState.disconnected) {
      error = 'Голосовая связь прервана. Подключитесь снова.';
      unawaited(_releaseCurrent());
    }
    notifyListeners();
  }

  Future<void> _releaseCurrent() {
    final room = _room;
    _room = null;
    channel = null;
    if (room == null) return Future.value();
    room.removeListener(_roomChanged);
    return _release(room);
  }

  Future<void> _release(lk.Room room) async {
    try {
      await room.disconnect();
    } catch (_) {
      // Disposing the room also stops local media.
    } finally {
      await room.dispose();
    }
  }

  @override
  void dispose() {
    _closed = true;
    unawaited(_releaseCurrent());
    super.dispose();
  }
}
