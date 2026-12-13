import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'models.dart';
import 'style.dart';

class ChannelActions extends StatefulWidget {
  const ChannelActions({
    super.key,
    required this.enabled,
    required this.private,
    required this.onAdd,
    required this.onSettings,
    required this.builder,
  });
  final bool enabled, private;
  final VoidCallback onAdd, onSettings;
  final Widget Function(Widget actions, VoidCallback? showActions) builder;

  @override
  State<ChannelActions> createState() => _ChannelActionsState();
}

class _ChannelActionsState extends State<ChannelActions> {
  bool hover = false, focus = false;
  @override
  Widget build(BuildContext context) {
    if (!widget.enabled) return widget.builder(const SizedBox.shrink(), null);
    final visible = hover || focus;
    final reduced = MediaQuery.disableAnimationsOf(context);
    return MouseRegion(
      onEnter: (_) => setState(() => hover = true),
      onExit: (_) => setState(() => hover = false),
      child: Focus(
        canRequestFocus: false,
        onFocusChange: (value) => setState(() => focus = value),
        child: widget.builder(
          AnimatedSwitcher(
            duration: reduced
                ? Duration.zero
                : const Duration(milliseconds: 160),
            transitionBuilder: (child, animation) => FadeTransition(
              opacity: animation,
              child: ScaleTransition(
                scale: animation.drive(Tween(begin: .8, end: 1.0)),
                child: child,
              ),
            ),
            child: visible
                ? Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _button(
                        widget.private
                            ? 'Добавить участника'
                            : 'Пригласить на сервер',
                        Icons.person_add_alt_1_rounded,
                        widget.onAdd,
                      ),
                      _button(
                        'Настройки канала',
                        Icons.settings_rounded,
                        widget.onSettings,
                      ),
                    ],
                  )
                : null,
          ),
          () => setState(() => hover = !hover),
        ),
      ),
    );
  }

  Widget _button(String title, IconData icon, VoidCallback action) =>
      IconButton(
        tooltip: title,
        onPressed: action,
        padding: EdgeInsets.zero,
        constraints: const BoxConstraints.tightFor(width: 32, height: 36),
        style: IconButton.styleFrom(
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        ),
        icon: Icon(icon, color: darkGreen, size: 18),
      );
}

class ChannelActionDialog extends StatefulWidget {
  const ChannelActionDialog({
    super.key,
    required this.channel,
    required this.api,
    this.members,
  });
  final Channel channel;
  final SpaceVoiceApi api;
  final List<Member>? members;

  @override
  State<ChannelActionDialog> createState() => _ChannelActionDialogState();
}

class _ChannelActionDialogState extends State<ChannelActionDialog> {
  late String name = widget.channel.name;
  String? member, error;
  bool busy = false;
  bool get adding => widget.members != null;

  Future<void> submit() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      var channel = widget.channel;
      if (adding) {
        await widget.api.addChannelMember(channel.id, member!);
      } else {
        channel = await widget.api.renameChannel(channel.id, name.trim());
      }
      if (mounted) Navigator.pop(context, channel);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          error = e.label;
          busy = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(adding ? 'Добавить участника' : 'Настройки канала'),
    content: SizedBox(
      width: 340,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (adding) ...[
            Text('Доступ к каналу «${widget.channel.name}»'),
            const SizedBox(height: 16),
            if (widget.members!.isEmpty)
              const Text('На сервере пока нет других участников.')
            else
              DropdownButtonFormField<String>(
                isExpanded: true,
                hint: const Text('Выберите участника'),
                items: [
                  for (final m in widget.members!)
                    DropdownMenuItem(
                      value: m.id,
                      child: Text(m.name, overflow: TextOverflow.ellipsis),
                    ),
                ],
                onChanged: busy
                    ? null
                    : (value) => setState(() => member = value),
              ),
          ] else
            TextFormField(
              initialValue: name,
              autofocus: true,
              enabled: !busy,
              maxLength: 80,
              decoration: const InputDecoration(labelText: 'Название канала'),
              onChanged: (value) => setState(() => name = value),
            ),
          if (error != null)
            Text(
              error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: busy ? null : () => Navigator.pop(context),
        child: const Text('Отмена'),
      ),
      FilledButton(
        onPressed:
            busy ||
                (adding
                    ? member == null
                    : name.trim().isEmpty || name.trim() == widget.channel.name)
            ? null
            : submit,
        child: Text(adding ? 'Добавить' : 'Сохранить'),
      ),
    ],
  );
}
