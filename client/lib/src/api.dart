import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:web_socket_channel/web_socket_channel.dart';

import 'models.dart';
import 'socket_web.dart' if (dart.library.io) 'socket_native.dart';

class ApiException implements Exception {
  const ApiException(this.status, this.code);
  final int status;
  final String code;

  String get label => switch (code) {
    'invalid_credentials' => 'Проверьте почту и пароль.',
    'email_in_use' => 'Аккаунт с этой почтой уже существует.',
    'invalid_credentials_format' => 'Проверьте формат почты и пароль.',
    'invalid_display_name' => 'Укажите имя длиной до 40 символов.',
    'invalid_session' => 'Сессия истекла. Войдите снова.',
    'invalid_origin' => 'Откройте веб-версию по адресу SpaceVoice.',
    'invite_not_found' => 'Приглашение истекло или уже использовано.',
    'already_member' => 'Вы уже на этом сервере.',
    'owner_required' => 'Это действие доступно владельцу сервера.',
    'invalid_channel_members' => 'Проверьте выбранных участников сервера.',
    'channel_member_unavailable' =>
      'У участника уже есть доступ или он недоступен.',
    'channel_exists' => 'Канал с таким названием уже есть.',
    'channel_not_found' => 'Канал недоступен.',
    'voice_unavailable' => 'Медиасервер пока недоступен.',
    'auth_rate_limited' => 'Слишком много попыток. Попробуйте через минуту.',
    'unreachable' => 'Нет связи с сервером. Попробуйте ещё раз.',
    'invalid_logo' =>
      'Не удалось сохранить логотип. Выберите другое изображение.',
    'invalid_name' || 'invalid_channel' => 'Укажите название до 80 символов.',
    _ => status >= 500 ? 'Сервер временно недоступен.' : 'Запрос не выполнен.',
  };
}

class SpaceVoiceApi {
  SpaceVoiceApi({Uri? origin, http.Client? client})
    : origin =
          origin ??
          (kIsWeb
              ? Uri.base.resolve('/')
              : Uri.parse(
                  const String.fromEnvironment(
                    'SPACEVOICE_API_URL',
                    defaultValue: 'http://127.0.0.1:8080',
                  ),
                )),
      _client = client ?? http.Client();

  final Uri origin;
  final http.Client _client;
  String? _token;
  VoidCallback? onSessionExpired;

  Future<Account> me() async => Account.fromJson(
    await _request('GET', '/v1/me', notifyExpired: false) as Json,
  );

  Future<void> register(String email, String password, String name) async {
    await _request(
      'POST',
      '/v1/auth/register',
      body: {'email': email, 'password': password, 'display_name': name},
      credentials: true,
    );
  }

  Future<Account> login(String email, String password) async {
    final result = await _request(
      'POST',
      '/v1/auth/login',
      body: {'email': email, 'password': password},
      credentials: true,
    ) as Json;
    _token = result['token'] as String?;
    return Account.fromJson(result['user'] as Json);
  }

  Future<void> logout() async {
    await _request('POST', '/v1/auth/logout');
    _token = null;
  }

  Future<List<Space>> spaces() =>
      _pages('/v1/spaces', Space.fromJson, (space) => space.id);

  Future<Space> createSpace(String name, {Uint8List? logo}) async =>
      Space.fromJson(
        await _request(
          'POST',
          '/v1/spaces',
          body: {'name': name, if (logo != null) 'logo': base64Encode(logo)},
        ) as Json,
      );

  Future<List<Channel>> channels(String spaceId) => _pages(
    '/v1/spaces/$spaceId/channels',
    Channel.fromJson,
    (channel) => channel.id,
  );

  Future<List<Member>> members(String spaceId) => _pages(
    '/v1/spaces/$spaceId/members',
    Member.fromJson,
    (member) => member.id,
  );

  Future<Channel> createChannel(
    String spaceId,
    String name,
    String kind, {
    bool isPrivate = false,
    List<String> memberIds = const [],
  }) async => Channel.fromJson(
    await _request(
      'POST',
      '/v1/spaces/$spaceId/channels',
      body: {
        'name': name,
        'kind': kind,
        if (isPrivate) 'private': true,
        if (isPrivate && memberIds.isNotEmpty) 'member_ids': memberIds,
      },
    ) as Json,
  );

  Future<Channel> renameChannel(String id, String name) async =>
      Channel.fromJson(
        await _request('PATCH', '/v1/channels/$id', body: {'name': name})
            as Json,
      );

  Future<void> addChannelMember(String id, String memberId) async {
    await _request(
      'POST',
      '/v1/channels/$id/members',
      body: {'member_id': memberId},
    );
  }

  Future<String> createInvite(String spaceId) async {
    final result =
        await _request('POST', '/v1/spaces/$spaceId/invites') as Json;
    return result['code'] as String;
  }

  Future<String> acceptInvite(String code) async {
    final result = await _request(
      'POST',
      '/v1/invites/accept',
      body: {'code': code},
    ) as Json;
    return result['space_id'] as String;
  }

  Future<List<Message>> messages(String channelId, {int? after, int? before}) =>
      _list(
        '/v1/channels/$channelId/messages',
        Message.fromJson,
        query: {
          if (after != null) 'after_seq': '$after',
          if (before != null) 'before_seq': '$before',
        },
      );

  Future<Message> send(String channelId, String text, String clientId) async =>
      Message.fromJson(
        await _request(
          'POST',
          '/v1/channels/$channelId/messages',
          body: {'text': text, 'client_message_id': clientId},
        ) as Json,
      );

  Future<({String url, String token})> voiceToken(String channelId) async {
    final data =
        await _request('POST', '/v1/channels/$channelId/voice-token') as Json;
    return (
      url: data['server_url'] as String,
      token: data['participant_token'] as String,
    );
  }

  WebSocketChannel openEvents() => openSocket(
    origin
        .resolve('/v1/events')
        .replace(scheme: origin.scheme == 'https' ? 'wss' : 'ws'),
    _token,
  );

  Future<List<T>> _pages<T>(
    String path,
    T Function(Json) parse,
    String Function(T) id,
  ) async {
    final result = <T>[];
    var cursor = '';
    while (true) {
      final page = await _list(
        path,
        parse,
        query: {if (cursor.isNotEmpty) 'after_id': cursor},
      );
      result.addAll(page);
      if (page.length < 100) return result;
      cursor = id(page.last);
    }
  }

  Future<List<T>> _list<T>(
    String path,
    T Function(Json) parse, {
    Map<String, String> query = const {},
  }) async {
    final data = await _request('GET', path, query: query) as List<dynamic>;
    return data.map((item) => parse(item as Json)).toList();
  }

  Future<Object?> _request(
    String method,
    String path, {
    Json? body,
    Map<String, String> query = const {},
    bool credentials = false,
    bool notifyExpired = true,
  }) async {
    final request = http.Request(
      method,
      origin
          .resolve(path)
          .replace(queryParameters: query.isEmpty ? null : query),
    );
    if (credentials && !kIsWeb) {
      request.headers['X-SpaceVoice-Client'] = 'desktop';
    } else if (_token != null) {
      request.headers['Authorization'] = 'Bearer $_token';
    }
    if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.body = jsonEncode(body);
    }
    http.Response response;
    try {
      response = await _client
          .send(request)
          .then(http.Response.fromStream)
          .timeout(const Duration(seconds: 10));
    } on TimeoutException {
      throw const ApiException(503, 'unreachable');
    } on http.ClientException {
      throw const ApiException(503, 'unreachable');
    }
    Object? result;
    if (response.bodyBytes.isNotEmpty) {
      try {
        result = jsonDecode(utf8.decode(response.bodyBytes));
      } on FormatException {
        throw ApiException(response.statusCode, 'invalid_response');
      }
    }
    if (response.statusCode >= 400) {
      if (response.statusCode == 401 && !credentials && notifyExpired) {
        _token = null;
        onSessionExpired?.call();
      }
      throw ApiException(
        response.statusCode,
        result is Json
            ? result['error'] as String? ?? 'request_failed'
            : 'request_failed',
      );
    }
    return result;
  }

  void close() => _client.close();
}
