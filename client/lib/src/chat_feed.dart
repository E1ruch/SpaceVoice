import 'dart:async';
import 'dart:collection';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import 'api.dart';
import 'models.dart';

class ChatFeed extends ChangeNotifier {
  ChatFeed(this.api, this.channel) {
    unawaited(_run());
  }

  final SpaceVoiceApi api;
  final Channel channel;
  final _messages = SplayTreeMap<int, Message>();
  WebSocketChannel? _socket;
  Timer? _retry;
  Completer<void>? _retryWait;
  bool _closed = false;
  bool _initialized = false;
  int _cursor = 0;
  bool connected = false;
  bool loading = true;
  bool loadingEarlier = false;
  bool canLoadEarlier = false;
  String? failure;

  List<Message> get messages => _messages.values.toList(growable: false);

  Future<void> _run() async {
    var delay = 1;
    while (!_closed) {
      try {
        await _initialize();
        if (_closed) return;
        final socket = api.openEvents();
        _socket = socket;
        await socket.ready.timeout(const Duration(seconds: 8));
        if (_closed) return;
        await _subscribe(socket, () => delay = 1);
      } catch (error) {
        if (!_closed && !_initialized) {
          failure = error is ApiException
              ? error.label
              : 'Не удалось загрузить чат.';
          loading = false;
        }
      } finally {
        final socket = _socket;
        _socket = null;
        if (socket != null) unawaited(_closeSocket(socket));
      }
      if (_closed) return;
      connected = false;
      notifyListeners();
      final wait = Completer<void>();
      _retryWait = wait;
      _retry = Timer(Duration(seconds: delay), wait.complete);
      await wait.future;
      _retryWait = null;
      delay = (delay * 2).clamp(1, 15);
    }
  }

  Future<void> _initialize() async {
    if (_initialized) return;
    final initial = await api.messages(channel.id);
    if (_closed) return;
    for (final message in initial) {
      _messages[message.seq] = message;
    }
    _cursor = _messages.lastKey() ?? 0;
    canLoadEarlier = (_messages.firstKey() ?? 1) > 1;
    _initialized = true;
    loading = false;
    failure = null;
    notifyListeners();
  }

  Future<void> _subscribe(WebSocketChannel socket, VoidCallback onReady) async {
    final events = StreamIterator(socket.stream);
    try {
      socket.sink.add(
        jsonEncode({'type': 'subscribe', 'channel_id': channel.id}),
      );
      if (!await events.moveNext().timeout(const Duration(seconds: 8)) ||
          _closed) {
        return;
      }
      final ack = jsonDecode(events.current as String) as Json;
      if (ack['type'] != 'subscribed' || ack['channel_id'] != channel.id) {
        return;
      }
      await _catchUp();
      if (_closed) return;
      connected = true;
      onReady();
      notifyListeners();
      while (!_closed && await events.moveNext()) {
        final event = jsonDecode(events.current as String) as Json;
        if (event['type'] != 'message.created' ||
            event['channel_id'] != channel.id) {
          continue;
        }
        final message = Message.fromJson(event['message'] as Json);
        _messages[message.seq] = message;
        _advance();
        if (message.seq > _cursor) await _catchUp();
        if (!_closed) notifyListeners();
      }
    } finally {
      await events.cancel();
    }
  }

  Future<void> _catchUp() async {
    while (!_closed) {
      final page = await api.messages(channel.id, after: _cursor);
      if (_closed) return;
      for (final message in page) {
        _messages[message.seq] = message;
      }
      final previous = _cursor;
      _advance();
      if (page.length < 100 || _cursor == previous) return;
    }
  }

  void _advance() {
    while (_messages.containsKey(_cursor + 1)) {
      _cursor++;
    }
  }

  Future<void> loadEarlier() async {
    final first = _messages.firstKey();
    if (first == null || loadingEarlier || !canLoadEarlier) return;
    loadingEarlier = true;
    notifyListeners();
    try {
      final page = await api.messages(channel.id, before: first);
      if (_closed) return;
      for (final message in page) {
        _messages[message.seq] = message;
      }
      canLoadEarlier = page.isNotEmpty && (_messages.firstKey() ?? 1) > 1;
    } finally {
      if (!_closed) {
        loadingEarlier = false;
        notifyListeners();
      }
    }
  }

  Future<void> send(String text, String clientId) async {
    final message = await api.send(channel.id, text, clientId);
    if (_closed) return;
    if (!_initialized) await _initialize();
    if (_closed) return;
    _messages[message.seq] = message;
    _advance();
    notifyListeners();
  }

  Future<void> _closeSocket(WebSocketChannel socket) async {
    try {
      await socket.sink.close().timeout(const Duration(seconds: 2));
    } catch (_) {
      // The socket may have failed before the handshake.
    }
  }

  @override
  void dispose() {
    _closed = true;
    _retry?.cancel();
    final wait = _retryWait;
    if (wait != null && !wait.isCompleted) wait.complete();
    final socket = _socket;
    if (socket != null) unawaited(_closeSocket(socket));
    super.dispose();
  }
}
