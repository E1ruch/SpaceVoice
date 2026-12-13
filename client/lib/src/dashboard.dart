import 'dart:async';
import 'dart:math' show pi;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';

import 'api.dart';
import 'chat_feed.dart';
import 'channel_dialog.dart';
import 'channel_actions.dart';
import 'design_system/icons.dart';
import 'group_action_dialog.dart';
import 'models.dart';
import 'space_dialog.dart';
import 'style.dart';
import 'voice.dart';

enum _ServerAction {
  invite('Пригласить на сервер', Icons.group_add_rounded),
  settings('Настройки сервера', Icons.settings_rounded),
  channel('Создать канал', Icons.add_circle_rounded),
  category('Создать категорию', Icons.create_new_folder_rounded);

  const _ServerAction(this.label, this.icon);
  final String label;
  final IconData icon;
}

class Dashboard extends StatefulWidget {
  const Dashboard({
    super.key,
    required this.api,
    required this.account,
    required this.onLogout,
  });

  final SpaceVoiceApi api;
  final Account account;
  final Future<void> Function() onLogout;

  @override
  State<Dashboard> createState() => _DashboardState();
}

class _DashboardState extends State<Dashboard> {
  final _searchInput = TextEditingController();
  final _searchFocus = FocusNode();
  final _draft = TextEditingController();
  final _draftFocus = FocusNode();
  final _scroll = ScrollController();
  late final VoiceController _voice = VoiceController(widget.api);
  List<Space> _spaces = [];
  final _collapsed = <(String, String)>{};
  List<Channel> _channels = [];
  Map<String, Member> _members = {};
  Space? _space;
  ChatFeed? _feed;
  bool _loading = true;
  bool _loadingSpace = false;
  bool _working = false;
  bool _membersOpen = false;
  bool _searching = false;
  String _query = '';
  bool _serverMenuOpen = false;
  int _spaceGeneration = 0;
  int _groupsGeneration = 0;
  ChatFeed? _sendingFeed;
  ({String text, String id})? _pendingMessage;

  @override
  void initState() {
    super.initState();
    _voice.addListener(_refresh);
    unawaited(_loadSpaces());
  }

  void _refresh() {
    if (mounted) setState(() {});
  }

  void _feedChanged() {
    final atBottom = !_scroll.hasClients || _scroll.position.extentAfter < 72;
    _refresh();
    if (atBottom && _query.isEmpty) _scrollToLatest();
  }

  void _scrollToLatest() {
    final feed = _feed;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && identical(feed, _feed) && _scroll.hasClients) {
        _scroll.jumpTo(_scroll.position.maxScrollExtent);
      }
    });
  }

  Future<void> _loadSpaces({String? selectId}) async {
    final request = ++_groupsGeneration;
    try {
      final spaces = await widget.api.spaces();
      if (!mounted || request != _groupsGeneration) return;
      final previous = selectId ?? _space?.id;
      spaces.sort((a, b) => a.name.compareTo(b.name));
      setState(() {
        _spaces = spaces;
        _loading = false;
      });
      if (spaces.isNotEmpty) {
        final selection =
            spaces.where((space) => space.id == previous).firstOrNull ??
            spaces.first;
        await _selectSpace(selection);
      }
    } on ApiException catch (error) {
      if (!mounted || request != _groupsGeneration) return;
      setState(() => _loading = false);
      _error(error.label, retry: _loadSpaces);
    }
  }

  Future<void> _selectSpace(Space space) async {
    final generation = ++_spaceGeneration;
    final previous = _space?.id == space.id ? _feed?.channel.id : null;
    if (_space?.id != space.id) {
      _replaceFeed(null);
      _channels = [];
      _members = {};
    }
    setState(() {
      _space = space;
      _loadingSpace = true;
    });
    try {
      final channelsFuture = widget.api.channels(space.id);
      final membersFuture = widget.api.members(space.id);
      final (channels, members) = await (channelsFuture, membersFuture).wait;
      if (!mounted || generation != _spaceGeneration) return;
      channels.sort((a, b) {
        if (a.name == 'общий' && !a.isVoice) {
          return b.name == 'общий' && !b.isVoice ? 0 : -1;
        }
        if (b.name == 'общий' && !b.isVoice) return 1;
        return a.name.compareTo(b.name);
      });
      _channels = channels;
      _members = {for (final member in members) member.id: member};
      _replaceFeed(
        channels
                .where((channel) => channel.id == previous && !channel.isVoice)
                .firstOrNull ??
            channels.where((channel) => !channel.isVoice).firstOrNull,
      );
    } catch (error) {
      if (!mounted || generation != _spaceGeneration) return;
      _error(
        error is ApiException
            ? error.label
            : 'Не удалось загрузить каналы сервера.',
        retry: () => _selectSpace(space),
      );
    } finally {
      if (mounted && generation == _spaceGeneration) {
        setState(() => _loadingSpace = false);
      }
    }
  }

  void _replaceFeed(Channel? channel) {
    if (_feed?.channel.id == channel?.id) {
      if (channel != null) _feed!.channel = channel;
      return;
    }
    _searching = false;
    _searchInput.clear();
    _query = '';
    _feed?.dispose();
    _feed = channel == null
        ? null
        : (ChatFeed(widget.api, channel)..addListener(_feedChanged));
    _draft.clear();
    _pendingMessage = null;
  }

  void _error(String message, {VoidCallback? retry}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(message),
          action: retry == null
              ? null
              : SnackBarAction(label: 'Повторить', onPressed: retry),
        ),
      );
  }

  Future<void> _action(Future<void> Function() run) async {
    if (_working) return;
    setState(() => _working = true);
    try {
      await run();
    } on ApiException catch (error) {
      _error(error.label);
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  Future<void> _addGroup(
    BuildContext anchor, {
    required bool inDrawer,
    GroupAction initial = GroupAction.menu,
  }) async {
    final id = await showGroupActionDialog(
      anchor,
      initial: initial,
      submit: (action, value, logo) async {
        if (action == GroupAction.join) return widget.api.acceptInvite(value);
        return (await widget.api.createSpace(value, logo: logo)).id;
      },
    );
    if (!mounted || id == null) return;
    if (inDrawer && anchor.mounted) Scaffold.of(anchor).closeDrawer();
    await _loadSpaces(selectId: id);
  }

  Future<void> _invite() async {
    final space = _space;
    if (space == null) return;
    await _action(() async {
      final code = await widget.api.createInvite(space.id);
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Приглашение на сервер'),
          content: SizedBox(
            width: 420,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Передайте код другу. Код действует сутки и используется один раз.',
                ),
                const SizedBox(height: 15),
                SelectableText(code, key: const Key('invite-code')),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Закрыть'),
            ),
            FilledButton.icon(
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: code));
                if (context.mounted) Navigator.pop(context);
              },
              icon: const Icon(Icons.copy_rounded, size: 17),
              label: const Text('Копировать код'),
            ),
          ],
        ),
      );
    });
  }

  Future<void> _createChannel(String kind) async {
    final space = _space;
    if (space == null || space.role != 'owner') return;
    final channel = await showSpaceDialog<Channel>(
      context,
      barrierLabel: 'Закрыть окно создания канала',
      builder: (_) => ChannelDialog(
        initialKind: kind,
        members: _members.values.where((m) => m.role != 'owner').toList(),
        create: (name, type, private, ids) => widget.api.createChannel(
          space.id,
          name,
          type,
          isPrivate: private,
          memberIds: ids,
        ),
      ),
    );
    if (!mounted || channel == null || _space?.id != space.id) return;
    _collapsed.remove((space.id, channel.kind));
    await _selectSpace(space);
    if (mounted && _space?.id == space.id && !channel.isVoice) {
      setState(() => _replaceFeed(channel));
    }
  }

  Future<void> _reloadMembers() async {
    final space = _space;
    if (space == null) return;
    try {
      final members = await widget.api.members(space.id);
      if (mounted && _space?.id == space.id) {
        setState(
          () => _members = {for (final member in members) member.id: member},
        );
      }
    } on ApiException catch (error) {
      _error(error.label);
    }
  }

  Future<void> _send() async {
    final feed = _feed;
    final text = _draft.text.trim();
    if (text.isEmpty || feed == null || _sendingFeed != null) return;
    final pending = _pendingMessage;
    final clientId = pending?.text == text ? pending!.id : const Uuid().v4();
    _pendingMessage = (text: text, id: clientId);
    setState(() => _sendingFeed = feed);
    try {
      await feed.send(text, clientId);
      if (!mounted || _feed != feed) return;
      if (_draft.text.trim() == text) _draft.clear();
      _pendingMessage = null;
      _draftFocus.requestFocus();
      _scrollToLatest();
    } on ApiException catch (error) {
      if (_feed == feed) _error(error.label);
    } finally {
      if (mounted) setState(() => _sendingFeed = null);
    }
  }

  String _name(String id) => id == widget.account.id
      ? widget.account.name
      : _members[id]?.name ?? 'Участник';

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final showChannels = constraints.maxWidth >= 740;
      final showMembers = constraints.maxWidth >= 1110 && _space != null;
      return Scaffold(
        backgroundColor: Colors.white,
        drawer: showChannels
            ? null
            : Drawer(
                backgroundColor: Colors.white,
                width: 318,
                child: _navigation(inDrawer: true),
              ),
        endDrawer: showMembers || _space == null
            ? null
            : Drawer(
                backgroundColor: Colors.white,
                width: 286,
                child: _peoplePane(),
              ),
        body: SafeArea(
          child: Column(
            children: [
              _topBar(showChannels),
              Expanded(
                child: Row(
                  children: [
                    if (showChannels)
                      SizedBox(width: 318, child: _navigation()),
                    Expanded(child: _center(showMembers)),
                    if (showMembers)
                      TweenAnimationBuilder<double>(
                        tween: Tween(end: _membersOpen ? 1.0 : 0.0),
                        duration: _motion,
                        curve: Curves.easeOutCubic,
                        builder: (_, progress, child) => progress == 0
                            ? const SizedBox.shrink()
                            : ClipRect(
                                child: Align(
                                  alignment: Alignment.centerLeft,
                                  widthFactor: progress,
                                  child: child,
                                ),
                              ),
                        child: SizedBox(
                          width: 246,
                          child: Padding(
                            padding: const EdgeInsets.only(
                              right: 12,
                              bottom: 12,
                            ),
                            child: _peoplePane(),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      );
    },
  );

  Duration get _motion => MediaQuery.disableAnimationsOf(context)
      ? Duration.zero
      : const Duration(milliseconds: 190);

  static const _panelColor = Color(0xfff3f7f6);
  static const _panelRadius = BorderRadius.all(Radius.circular(20));

  Widget _topBar(bool showChannels) => Container(
    height: 62,
    padding: EdgeInsets.symmetric(horizontal: showChannels ? 20 : 6),
    child: Row(
      children: [
        if (!showChannels)
          Builder(
            builder: (context) => IconButton(
              tooltip: 'Открыть каналы',
              onPressed: () => Scaffold.of(context).openDrawer(),
              icon: const Icon(Icons.menu_rounded),
            ),
          ),
        const Expanded(
          child: Align(
            alignment: Alignment.centerLeft,
            child: FittedBox(fit: BoxFit.scaleDown, child: Wordmark()),
          ),
        ),
        PopupMenuButton<String>(
          tooltip: 'Меню аккаунта',
          onSelected: (_) => _action(widget.onLogout),
          itemBuilder: (_) => [
            PopupMenuItem(enabled: false, child: Text(widget.account.email)),
            const PopupMenuItem(value: 'logout', child: Text('Выйти')),
          ],
          child: Padding(
            padding: const EdgeInsets.all(4),
            child: Avatar(widget.account.name, size: 32),
          ),
        ),
      ],
    ),
  );

  Widget _serverButton(Space space) {
    final active = _space?.id == space.id;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: AnimatedScale(
        scale: active ? 1 : .92,
        duration: _motion,
        curve: Curves.easeOutCubic,
        child: IconButton(
          tooltip: space.name,
          isSelected: active,
          style: IconButton.styleFrom(
            padding: EdgeInsets.zero,
            backgroundColor: active ? mint : Colors.transparent,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(17),
            ),
            fixedSize: const Size.square(50),
            side: BorderSide(
              color: active ? green : Colors.transparent,
              width: 1.5,
            ),
          ),
          onPressed: () => _selectSpace(space),
          icon: space.logo == null
              ? Avatar(space.name, size: 38)
              : ClipRRect(
                  borderRadius: BorderRadius.circular(13),
                  child: Image.memory(
                    space.logo!,
                    width: 38,
                    height: 38,
                    fit: BoxFit.cover,
                  ),
                ),
        ),
      ),
    );
  }

  Widget _navigation({bool inDrawer = false}) => Padding(
    padding: EdgeInsets.only(
      bottom: 12,
      top: inDrawer ? 12 : 0,
      right: inDrawer ? 8 : 0,
    ),
    child: Row(
      children: [
        SizedBox(
          width: 72,
          child: ListView(
            padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
            children: [
              for (final space in _spaces) _serverButton(space),
              Builder(
                builder: (context) => IconButton(
                  tooltip: 'Добавить сервер',
                  style: IconButton.styleFrom(
                    foregroundColor: green,
                    backgroundColor: mint,
                    fixedSize: const Size.square(48),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(16),
                    ),
                  ).copyWith(overlayColor: actionOverlay),
                  onPressed: _working
                      ? null
                      : () => _addGroup(context, inDrawer: inDrawer),
                  icon: const Icon(SpaceIcons.add, size: 23),
                ),
              ),
            ],
          ),
        ),
        Expanded(
          child: Material(
            key: const Key('channel-panel'),
            color: _panelColor,
            borderRadius: _panelRadius,
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                _spaceHeading(),
                const Divider(height: 1, indent: 16, endIndent: 16),
                const SizedBox(height: 8),
                Expanded(
                  child: _loadingSpace && _channels.isEmpty
                      ? const Center(child: CircularProgressIndicator())
                      : ListView(
                          padding: const EdgeInsets.fromLTRB(10, 0, 10, 16),
                          children: [
                            if (_space != null) ...[
                              for (final kind in ['text', 'voice']) ...[
                                if (kind == 'voice') const SizedBox(height: 16),
                                _section(
                                  kind == 'text'
                                      ? 'Текстовые каналы'
                                      : 'Голосовые каналы',
                                  kind,
                                ),
                                if (!_collapsed.contains((_space!.id, kind)))
                                  for (final channel in _channels.where(
                                    (c) => c.kind == kind,
                                  ))
                                    _channelTile(channel, inDrawer),
                              ],
                            ],
                          ],
                        ),
                ),
                if (_voice.channel != null) _voiceControls(),
                if (_voice.error case final error?)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
                    child: Text(
                      error,
                      style: const TextStyle(color: red, fontSize: 12),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ],
    ),
  );

  Widget _spaceHeading() {
    final space = _space;
    final owner = space?.role == 'owner';
    final title = Row(
      children: [
        if (space?.logo case final logo?) ...[
          ClipRRect(
            borderRadius: BorderRadius.circular(9),
            child: Image.memory(logo, width: 28, height: 28, fit: BoxFit.cover),
          ),
          const SizedBox(width: 8),
        ],
        Flexible(
          child: Text(
            space?.name ?? 'Мои серверы',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: ink,
              fontWeight: FontWeight.w800,
              fontSize: 17,
            ),
          ),
        ),
        if (owner) ...[
          const SizedBox(width: 4),
          AnimatedRotation(
            turns: _serverMenuOpen ? .5 : 0,
            duration: _motion,
            child: const Icon(
              Icons.keyboard_arrow_down_rounded,
              size: 20,
              color: ink,
            ),
          ),
        ],
      ],
    );
    return Container(
      height: 62,
      padding: const EdgeInsets.only(left: 17, right: 9),
      child: Row(
        children: [
          Expanded(
            child: owner
                ? PopupMenuButton<_ServerAction>(
                    tooltip: 'Меню сервера',
                    enabled: !_working,
                    position: PopupMenuPosition.under,
                    color: Colors.white,
                    surfaceTintColor: Colors.transparent,
                    elevation: 5,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(16),
                      side: const BorderSide(color: line),
                    ),
                    onOpened: () => setState(() => _serverMenuOpen = true),
                    onCanceled: () => setState(() => _serverMenuOpen = false),
                    onSelected: (action) {
                      setState(() => _serverMenuOpen = false);
                      if (action == _ServerAction.invite) _invite();
                      if (action == _ServerAction.channel) {
                        _createChannel('text');
                      }
                    },
                    itemBuilder: (_) => [
                      for (final action in _ServerAction.values)
                        PopupMenuItem(
                          value: action,
                          height: 44,
                          enabled:
                              action == _ServerAction.invite ||
                              action == _ServerAction.channel,
                          child: Row(
                            children: [
                              Icon(
                                action.icon,
                                size: 19,
                                color: action == _ServerAction.invite
                                    ? green
                                    : null,
                              ),
                              const SizedBox(width: 10),
                              Flexible(
                                child: Text(
                                  action.label,
                                  style: const TextStyle(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                    ],
                    child: SizedBox(height: 44, child: title),
                  )
                : title,
          ),
          if (owner)
            IconButton(
              tooltip: 'Пригласить друга',
              onPressed: _working ? null : _invite,
              icon: const Icon(Icons.group_add_rounded, size: 21),
            ),
        ],
      ),
    );
  }

  Widget _section(String name, String kind) {
    final key = (_space!.id, kind);
    final collapsed = _collapsed.contains(key);
    return SizedBox(
      height: 36,
      child: Row(
        children: [
          const SizedBox(width: 7),
          Expanded(
            child: Semantics(
              expanded: !collapsed,
              button: true,
              child: InkWell(
                borderRadius: BorderRadius.circular(8),
                onTap: () => setState(() {
                  if (!_collapsed.remove(key)) _collapsed.add(key);
                }),
                child: Row(
                  children: [
                    Flexible(
                      child: Text(
                        name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: muted,
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    const SizedBox(width: 4),
                    AnimatedRotation(
                      turns: collapsed ? -.25 : 0,
                      duration: _motion,
                      curve: Curves.easeOutCubic,
                      child: const Icon(
                        Icons.keyboard_arrow_down_rounded,
                        color: muted,
                        size: 18,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (_space?.role == 'owner')
            IconButton(
              tooltip: kind == 'text'
                  ? 'Добавить текстовый канал'
                  : 'Добавить голосовой канал',
              onPressed: _working ? null : () => _createChannel(kind),
              padding: EdgeInsets.zero,
              icon: const Icon(Icons.add_rounded, color: muted, size: 20),
            ),
        ],
      ),
    );
  }

  Future<void> _channelAction(Channel channel, bool add) async {
    if (add && !channel.isPrivate) return _invite();
    final updated = await showDialog<Channel>(
      context: context,
      builder: (_) => ChannelActionDialog(
        channel: channel,
        api: widget.api,
        members: add
            ? _members.values.where((m) => m.role != 'owner').toList()
            : null,
      ),
    );
    if (!mounted || updated == null || _space?.id != channel.spaceId) return;
    if (add) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Доступ к каналу открыт')));
    } else {
      if (_voice.channel?.id == updated.id) _voice.channel = updated;
      await _selectSpace(_space!);
    }
  }

  Widget _channelTile(Channel channel, bool inDrawer) {
    final active = channel.isVoice
        ? _voice.channel?.id == channel.id
        : _feed?.channel.id == channel.id;
    return ChannelActions(
      key: ValueKey(channel.id),
      enabled: _space?.role == 'owner',
      onAdd: () => _channelAction(channel, true),
      onSettings: () => _channelAction(channel, false),
      private: channel.isPrivate,
      builder: (actions, showActions) => Material(
        animationDuration: _motion,
        color: active ? const Color(0xffd9f1e8) : _panelColor,
        borderRadius: BorderRadius.circular(13),
        child: ListTile(
          leading: Icon(
            channel.isVoice ? Icons.volume_up_outlined : Icons.tag_rounded,
            size: 20,
            color: active ? green : muted,
          ),
          minTileHeight: 44,
          minLeadingWidth: 22,
          title: Row(
            children: [
              if (channel.isPrivate)
                const Padding(
                  padding: EdgeInsets.only(right: 4),
                  child: Icon(
                    Icons.lock_outline_rounded,
                    size: 14,
                    color: muted,
                    semanticLabel: 'Приватный канал',
                  ),
                ),
              Flexible(
                child: Text(
                  channel.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontWeight: active ? FontWeight.w800 : FontWeight.w600,
                    fontSize: 14,
                  ),
                ),
              ),
            ],
          ),
          contentPadding: const EdgeInsets.symmetric(horizontal: 10),
          horizontalTitleGap: 8,
          selected: active,
          selectedTileColor: Colors.transparent,
          selectedColor: darkGreen,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(13),
          ),
          onLongPress: showActions,
          trailing: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (active && channel.isVoice && _voice.connected)
                Text(
                  '${_voice.participants.length}',
                  style: const TextStyle(color: green, fontSize: 12),
                ),
              actions,
            ],
          ),
          onTap: channel.isVoice && _voice.connecting
              ? null
              : () {
                  if (channel.isVoice) {
                    unawaited(_voice.join(channel));
                  } else {
                    setState(() => _replaceFeed(channel));
                  }
                  if (inDrawer) Navigator.of(context).pop();
                },
        ),
      ),
    );
  }

  Widget _voiceControls() => Container(
    key: const Key('voice-controls'),
    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 9),
    margin: const EdgeInsets.fromLTRB(9, 0, 9, 11),
    decoration: BoxDecoration(
      color: mint,
      borderRadius: BorderRadius.circular(12),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            const Icon(Icons.graphic_eq_rounded, color: green, size: 19),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                _voice.connected
                    ? 'Голос подключён'
                    : _voice.reconnecting
                    ? 'Переподключение'
                    : 'Подключение…',
                style: const TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: 14,
                ),
              ),
            ),
          ],
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(25, 2, 0, 4),
          child: Text(
            _voice.channel!.name,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(color: muted, fontSize: 12),
          ),
        ),
        Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            if (_voice.needsAudio)
              IconButton(
                tooltip: 'Включить звук',
                onPressed: _voice.enableAudio,
                icon: const Icon(Icons.headphones_outlined, size: 20),
              ),
            IconButton(
              tooltip: _voice.microphone
                  ? 'Выключить микрофон'
                  : 'Включить микрофон',
              onPressed: _voice.connected && !_voice.changingMic
                  ? _voice.toggleMicrophone
                  : null,
              icon: Icon(
                _voice.microphone ? Icons.mic_rounded : Icons.mic_off_outlined,
                size: 20,
              ),
            ),
            IconButton(
              tooltip: 'Покинуть голосовой канал',
              onPressed: _voice.connecting ? null : _voice.leave,
              icon: const Icon(Icons.call_end_rounded, size: 21, color: red),
            ),
          ],
        ),
      ],
    ),
  );

  Widget _center(bool inlineMembers) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    final space = _space;
    if (space == null) {
      return LayoutBuilder(
        builder: (context, constraints) => SingleChildScrollView(
          padding: const EdgeInsets.all(22),
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 720),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Ваш первый сервер',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  const SizedBox(height: 18),
                  Wrap(
                    spacing: 10,
                    runSpacing: 10,
                    children: [
                      FilledButton.icon(
                        onPressed: _working
                            ? null
                            : () => _addGroup(context, inDrawer: false),
                        icon: const Icon(Icons.add_rounded),
                        label: const Text('Создать сервер'),
                      ),
                      OutlinedButton(
                        onPressed: _working
                            ? null
                            : () => _addGroup(
                                context,
                                inDrawer: false,
                                initial: GroupAction.join,
                              ),
                        child: const Text('Присоединиться к серверу'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }
    final feed = _feed;
    return ColoredBox(
      color: Colors.white,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            key: const Key('channel-header'),
            height: 56,
            margin: const EdgeInsets.symmetric(horizontal: 18),
            padding: const EdgeInsets.only(left: 14, right: 6),
            decoration: const BoxDecoration(
              color: _panelColor,
              borderRadius: _panelRadius,
            ),
            child: Row(
              children: [
                Expanded(
                  child: LayoutBuilder(
                    builder: (_, constraints) {
                      final width = constraints.maxWidth;
                      final titleWidth = width < 300 ? 116.0 : 180.0;
                      final searchWidth = (width - titleWidth).clamp(
                        0.0,
                        300.0,
                      );
                      return Row(
                        children: [
                          Expanded(
                            child: LayoutBuilder(
                              builder: (_, available) => _channelTitle(
                                feed,
                                inlineMembers,
                                available.maxWidth,
                              ),
                            ),
                          ),
                          AnimatedSwitcher(
                            duration: MediaQuery.disableAnimationsOf(context)
                                ? Duration.zero
                                : const Duration(milliseconds: 300),
                            switchInCurve: Curves.easeOutCubic,
                            switchOutCurve: Curves.easeInCubic,
                            transitionBuilder: (child, animation) =>
                                SizeTransition(
                                  axis: Axis.horizontal,
                                  alignment: Alignment.centerRight,
                                  sizeFactor: animation,
                                  child: FadeTransition(
                                    opacity: animation,
                                    child: child,
                                  ),
                                ),
                            child: _searching
                                ? SizedBox(
                                    width: searchWidth,
                                    height: 36,
                                    child: _searchField(),
                                  )
                                : null,
                          ),
                        ],
                      );
                    },
                  ),
                ),
                if (feed != null)
                  IconButton(
                    tooltip: _searching ? 'Закрыть поиск' : 'Поиск по каналу',
                    onPressed: _toggleSearch,
                    icon: AnimatedRotation(
                      duration: _motion,
                      turns: _searching ? .5 : 0,
                      curve: Curves.easeOutCubic,
                      child: Icon(
                        _searching ? Icons.close_rounded : Icons.search_rounded,
                        color: _searching ? green : muted,
                        size: 23,
                      ),
                    ),
                  ),
              ],
            ),
          ),
          const Divider(height: 13, indent: 18, endIndent: 18),
          Expanded(
            child: feed == null
                ? Center(
                    child: _loadingSpace
                        ? const CircularProgressIndicator()
                        : const Text(
                            'Выберите текстовый канал.',
                            style: TextStyle(color: muted),
                          ),
                  )
                : TweenAnimationBuilder<double>(
                    key: ValueKey(feed.channel.id),
                    duration: _motion,
                    curve: Curves.easeOutCubic,
                    tween: Tween(begin: 0, end: 1),
                    builder: (_, t, child) => Opacity(
                      opacity: t,
                      child: Transform.translate(
                        offset: Offset(0, 5 * (1 - t)),
                        child: child,
                      ),
                    ),
                    child: _conversation(feed),
                  ),
          ),
          if (feed != null) _composer(feed),
        ],
      ),
    );
  }

  void _toggleSearch() {
    setState(() {
      _searching = !_searching;
      _searchInput.clear();
      _query = '';
    });
  }

  Widget _searchField() => CallbackShortcuts(
    key: const ValueKey('channel-search'),
    bindings: {const SingleActivator(LogicalKeyboardKey.escape): _toggleSearch},
    child: Focus(
      canRequestFocus: false,
      child: Builder(
        builder: (context) => DecoratedBox(
          key: const Key('search-frame'),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: Focus.of(context).hasFocus ? green : line,
              width: 1.5,
            ),
          ),
          child: Padding(
            padding: const EdgeInsets.only(left: 12, right: 2),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _searchInput,
                    focusNode: _searchFocus,
                    autofocus: true,
                    style: const TextStyle(fontSize: 14, height: 1.3),
                    cursorHeight: 17,
                    textInputAction: TextInputAction.search,
                    onChanged: (value) {
                      if (_searching) {
                        setState(() => _query = value.trim().toLowerCase());
                      }
                    },
                    decoration: const InputDecoration(
                      hintText: 'Поиск',
                      hintStyle: TextStyle(
                        fontSize: 14,
                        color: muted,
                        height: 1.3,
                      ),
                      isCollapsed: true,
                      filled: false,
                      contentPadding: EdgeInsets.zero,
                      border: InputBorder.none,
                      enabledBorder: InputBorder.none,
                      focusedBorder: InputBorder.none,
                    ),
                  ),
                ),
                if (_searchInput.text.isNotEmpty)
                  TextFieldTapRegion(
                    child: IconButton(
                      tooltip: 'Очистить поиск',
                      padding: EdgeInsets.zero,
                      constraints: const BoxConstraints.tightFor(
                        width: 32,
                        height: 32,
                      ),
                      style: IconButton.styleFrom(
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      icon: const Icon(
                        Icons.cancel_rounded,
                        size: 17,
                        color: muted,
                      ),
                      onPressed: () {
                        _searchInput.clear();
                        setState(() => _query = '');
                        _searchFocus.requestFocus();
                      },
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    ),
  );

  Widget _channelTitle(ChatFeed? feed, bool inlineMembers, double width) {
    final compact = width < 260;
    return Row(
      key: const ValueKey('channel-title'),
      children: [
        Icon(
          feed?.channel.isPrivate == true
              ? Icons.lock_outline_rounded
              : Icons.tag_rounded,
          color: green,
          size: 21,
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            feed?.channel.name ?? 'Каналы',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800),
          ),
        ),
        if (feed != null && !feed.connected && !feed.loading)
          const Tooltip(
            message: 'Восстановление соединения',
            child: Icon(Icons.cloud_off_outlined, color: muted, size: 18),
          ),
        if (feed != null && width >= 205) ...[
          SizedBox(width: compact ? 6 : 14),
          const Tooltip(
            message: 'Уведомления канала',
            child: Icon(Icons.notifications_rounded, color: muted, size: 22),
          ),
          SizedBox(width: compact ? 9 : 16),
          Tooltip(
            message: 'Закреплённые сообщения',
            child: Transform.rotate(
              angle: pi / 4,
              child: const Icon(Icons.push_pin_rounded, color: muted, size: 21),
            ),
          ),
        ],
        SizedBox(width: compact ? 0 : 6),
        Builder(
          builder: (context) => IconButton(
            tooltip: inlineMembers && _membersOpen
                ? 'Скрыть участников'
                : 'Открыть участников',
            onPressed: () {
              if (inlineMembers) {
                setState(() => _membersOpen = !_membersOpen);
              } else {
                Scaffold.of(context).openEndDrawer();
              }
            },
            icon: Icon(
              Icons.group_rounded,
              size: 23,
              color: inlineMembers && _membersOpen ? green : muted,
            ),
          ),
        ),
      ],
    );
  }

  Widget _conversation(ChatFeed feed) {
    final messages = _query.isEmpty
        ? feed.messages
        : feed.messages
              .where((message) => message.text.toLowerCase().contains(_query))
              .toList();
    final content = <Widget>[
      if (feed.canLoadEarlier)
        Center(
          child: TextButton(
            onPressed: feed.loadingEarlier
                ? null
                : () async {
                    try {
                      await feed.loadEarlier();
                    } on ApiException catch (error) {
                      _error(error.label);
                    }
                  },
            child: Text(
              feed.loadingEarlier
                  ? 'Загрузка…'
                  : 'Показать предыдущие сообщения',
            ),
          ),
        ),
      if (messages.isEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 28, bottom: 90),
          child: Center(
            child: feed.loading
                ? const CircularProgressIndicator()
                : Text(
                    feed.failure ??
                        (_query.isNotEmpty
                            ? 'В загруженных сообщениях совпадений нет.'
                            : 'Здесь пока тихо. Напишите первое сообщение.'),
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: muted),
                  ),
          ),
        ),
    ];
    return CustomScrollView(
      key: PageStorageKey((feed.channel.id, _query.isNotEmpty)),
      controller: _query.isEmpty ? _scroll : null,
      primary: false,
      slivers: [
        if (content.isNotEmpty)
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: 18),
            sliver: SliverList.list(children: content),
          ),
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(18, 0, 18, 10),
          sliver: SliverList.builder(
            itemCount: messages.length,
            itemBuilder: (_, index) {
              final item = messages[index];
              final previous = index == 0 ? null : messages[index - 1];
              final showDay =
                  previous == null ||
                  !DateUtils.isSameDay(item.createdAt, previous.createdAt);
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [if (showDay) _date(item.createdAt), _message(item)],
              );
            },
          ),
        ),
      ],
    );
  }

  Widget _date(DateTime date) {
    final label = DateUtils.isSameDay(date, DateTime.now())
        ? 'Сегодня'
        : '${date.day.toString().padLeft(2, '0')}.${date.month.toString().padLeft(2, '0')}.${date.year}';
    return Center(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 5),
        margin: const EdgeInsets.only(bottom: 6),
        decoration: BoxDecoration(
          color: _panelColor,
          borderRadius: BorderRadius.circular(18),
        ),
        child: Text(
          label,
          style: const TextStyle(
            color: muted,
            fontSize: 12,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
    );
  }

  Widget _message(Message message) {
    final name = _name(message.authorId);
    final stamp =
        '${message.createdAt.hour.toString().padLeft(2, '0')}:${message.createdAt.minute.toString().padLeft(2, '0')}';
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 3),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Avatar(name, size: 38),
          const SizedBox(width: 11),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 9,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      name,
                      style: const TextStyle(
                        color: ink,
                        fontWeight: FontWeight.w800,
                        fontSize: 14,
                      ),
                    ),
                    Text(
                      stamp,
                      style: const TextStyle(color: muted, fontSize: 11),
                    ),
                  ],
                ),
                const SizedBox(height: 3),
                SelectionArea(
                  child: Text(
                    message.text,
                    style: const TextStyle(
                      color: ink,
                      height: 1.38,
                      fontSize: 14,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _composer(ChatFeed feed) => Padding(
    padding: const EdgeInsets.fromLTRB(18, 10, 18, 12),
    child: Row(
      children: [
        Expanded(
          child: TextField(
            key: const Key('message-input'),
            controller: _draft,
            focusNode: _draftFocus,
            textInputAction: TextInputAction.send,
            maxLength: 2000,
            onSubmitted: (_) => _send(),
            decoration: InputDecoration(
              fillColor: _panelColor,
              hintStyle: const TextStyle(color: muted, fontSize: 15),
              enabledBorder: const OutlineInputBorder(
                borderRadius: _panelRadius,
                borderSide: BorderSide.none,
              ),
              focusedBorder: const OutlineInputBorder(
                borderRadius: _panelRadius,
                borderSide: BorderSide(color: green, width: 1.4),
              ),
              hintText: 'Написать в #${feed.channel.name}',
              counterText: '',
            ),
          ),
        ),
        const SizedBox(width: 9),
        ValueListenableBuilder<TextEditingValue>(
          valueListenable: _draft,
          builder: (_, value, _) {
            final ready = value.text.trim().isNotEmpty && _sendingFeed == null;
            return AnimatedScale(
              duration: _motion,
              scale: ready ? 1 : .92,
              curve: Curves.easeOutCubic,
              child: IconButton.filled(
                key: const Key('send-message'),
                style: IconButton.styleFrom(
                  fixedSize: const Size.square(48),
                  disabledBackgroundColor: mint,
                  disabledForegroundColor: green,
                ),
                onPressed: ready ? _send : null,
                tooltip: 'Отправить',
                icon: const Icon(Icons.send_rounded, size: 21),
              ),
            );
          },
        ),
      ],
    ),
  );

  Widget _peoplePane() {
    final visibleMembers = _members.values.toList()
      ..sort((a, b) => a.name.compareTo(b.name));
    return Material(
      color: _panelColor,
      borderRadius: _panelRadius,
      clipBehavior: Clip.antiAlias,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 10, 10, 18),
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Участники',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
                ),
              ),
              IconButton(
                tooltip: 'Обновить участников',
                onPressed: _reloadMembers,
                icon: const Icon(Icons.refresh_rounded, size: 19),
              ),
              Builder(
                builder: (context) => IconButton(
                  tooltip: 'Закрыть участников',
                  icon: const Icon(Icons.close_rounded, size: 19),
                  onPressed: () {
                    final scaffold = Scaffold.of(context);
                    if (scaffold.isEndDrawerOpen) {
                      scaffold.closeEndDrawer();
                    } else {
                      setState(() => _membersOpen = false);
                    }
                  },
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          if (_voice.channel != null) ...[
            _peopleHeader('В голосовом канале'),
            for (final participant in _voice.participants)
              _person(
                participant.name.isEmpty
                    ? _name(participant.identity)
                    : participant.name,
                participant.isSpeaking
                    ? 'Говорит'
                    : participant.isMicrophoneEnabled()
                    ? 'Микрофон включён'
                    : 'Микрофон выключен',
                voice: true,
              ),
            const SizedBox(height: 14),
          ],
          _peopleHeader('На сервере · ${visibleMembers.length}'),
          for (final member in visibleMembers)
            _person(
              member.name,
              member.role == 'owner' ? 'Владелец сервера' : 'Участник',
            ),
        ],
      ),
    );
  }

  Widget _peopleHeader(String text) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 9),
    child: Text(
      text,
      style: const TextStyle(
        color: muted,
        fontSize: 13,
        fontWeight: FontWeight.w600,
      ),
    ),
  );

  Widget _person(String name, String info, {bool voice = false}) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 7),
    child: Row(
      children: [
        Avatar(name, size: 38),
        const SizedBox(width: 9),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: 14,
                ),
              ),
              Text(
                info,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 12, color: voice ? green : muted),
              ),
            ],
          ),
        ),
      ],
    ),
  );

  @override
  void dispose() {
    _feed?.dispose();
    _voice.dispose();
    _searchInput.dispose();
    _searchFocus.dispose();
    _draft.dispose();
    _draftFocus.dispose();
    _scroll.dispose();
    super.dispose();
  }
}
