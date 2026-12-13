import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'models.dart';
import 'style.dart';

typedef CreateChannel = Future<Channel> Function(
  String name,
  String kind,
  bool isPrivate,
  List<String> memberIds,
);

class ChannelDialog extends StatefulWidget {
  const ChannelDialog({
    super.key,
    required this.initialKind,
    required this.members,
    required this.create,
  });
  final String initialKind;
  final List<Member> members;
  final CreateChannel create;

  @override
  State<ChannelDialog> createState() => _ChannelDialogState();
}

class _ChannelDialogState extends State<ChannelDialog> {
  final name = TextEditingController();
  final focus = FocusNode();
  final selected = <String>{};
  late String kind = widget.initialKind;
  bool private = false;
  bool busy = false;
  String? error;
  static const heading = TextStyle(
    color: ink,
    fontWeight: FontWeight.w700,
    fontSize: 15,
  );
  static const caption = TextStyle(color: muted, fontSize: 13, height: 1.4);
  static const emojis = [
    '💬',
    '🎮',
    '🎧',
    '🎵',
    '🎬',
    '📢',
    '📌',
    '📚',
    '🛠️',
    '💡',
    '🔥',
    '⚡',
    '🌿',
    '🚀',
    '🪐',
    '⭐',
    '🏆',
    '🎯',
    '💚',
    '✨',
    '😎',
    '😂',
    '👋',
    '☕',
  ];
  bool get voice => kind == 'voice';
  bool get valid =>
      name.text.trim().isNotEmpty && name.text.trim().runes.length <= 80;

  @override
  void dispose() {
    name.dispose();
    focus.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    if (busy || !valid) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final channel = await widget.create(
        name.text.trim(),
        kind,
        private,
        private ? selected.toList() : [],
      );
      if (mounted) Navigator.pop(context, channel);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          busy = false;
          error = e.label;
        });
      }
    }
  }

  void insertEmoji(String emoji) {
    final selection = name.selection;
    final start = selection.isValid ? selection.start : name.text.length;
    final end = selection.isValid ? selection.end : start;
    final text = name.text.replaceRange(start, end, emoji);
    if (text.runes.length > 80) {
      setState(() => error = 'В названии может быть до 80 символов.');
      return;
    }
    name.value = TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: start + emoji.length),
    );
    setState(() => error = null);
    focus.requestFocus();
  }

  Duration get motion => MediaQuery.disableAnimationsOf(context)
      ? Duration.zero
      : const Duration(milliseconds: 260);

  Widget swap(Widget child) => AnimatedSwitcher(
    duration: motion,
    switchInCurve: Curves.easeOutCubic,
    switchOutCurve: Curves.easeInCubic,
    transitionBuilder: (child, progress) => FadeTransition(
      opacity: progress,
      child: ScaleTransition(
        scale: Tween<double>(begin: .7, end: 1).animate(progress),
        child: child,
      ),
    ),
    child: child,
  );

  Widget option(String value, String title, IconData icon) {
    final active = value == kind;
    return Expanded(
      child: Semantics(
        selected: active,
        button: true,
        child: InkWell(
          borderRadius: BorderRadius.circular(13),
          onTap: busy
              ? null
              : () => setState(() {
                  kind = value;
                  error = null;
                }),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 11),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(icon, size: 20, color: active ? green : muted),
                const SizedBox(width: 6),
                Flexible(
                  child: AnimatedDefaultTextStyle(
                    duration: motion,
                    style: Theme.of(context).textTheme.bodyMedium!
                        .merge(heading)
                        .copyWith(color: active ? green : muted),
                    child: Text(title),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget typePicker() => DecoratedBox(
    decoration: BoxDecoration(
      color: rail,
      borderRadius: BorderRadius.circular(16),
    ),
    child: Padding(
      padding: const EdgeInsets.all(4),
      child: Stack(
        children: [
          Positioned.fill(
            child: AnimatedAlign(
              duration: motion,
              curve: Curves.easeOutCubic,
              alignment: voice ? Alignment.centerRight : Alignment.centerLeft,
              child: FractionallySizedBox(
                widthFactor: .5,
                heightFactor: 1,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(12),
                    boxShadow: const [
                      BoxShadow(
                        color: Color(0x16123c32),
                        blurRadius: 8,
                        offset: Offset(0, 2),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          Material(
            color: Colors.transparent,
            child: Row(
              children: [
                option('text', 'Текст', Icons.tag_rounded),
                option('voice', 'Голос', Icons.volume_up_rounded),
              ],
            ),
          ),
        ],
      ),
    ),
  );

  Widget emblem() => TweenAnimationBuilder<double>(
    key: ValueKey(kind),
    tween: Tween(begin: 0, end: 1),
    duration: motion == Duration.zero
        ? Duration.zero
        : const Duration(milliseconds: 480),
    curve: Curves.easeOutBack,
    builder: (_, t, child) => Transform.scale(
      scale: .72 + .28 * t,
      child: Transform.rotate(angle: (t - 1) * .28, child: child),
    ),
    child: SizedBox(
      width: 132,
      height: 82,
      child: Stack(
        alignment: Alignment.center,
        children: [
          const Positioned(
            left: 5,
            top: 17,
            child: Icon(
              Icons.auto_awesome_rounded,
              size: 16,
              color: Color(0xff54cda8),
            ),
          ),
          const Positioned(
            right: 6,
            bottom: 14,
            child: Icon(Icons.star_rounded, size: 13, color: Color(0xff54cda8)),
          ),
          const Positioned(
            right: 20,
            top: 4,
            child: Icon(Icons.circle, size: 6, color: Color(0xff75deba)),
          ),
          Transform.translate(
            offset: const Offset(7, -3),
            child: Transform.rotate(
              angle: .21,
              child: const Icon(
                Icons.chat_bubble_rounded,
                size: 74,
                color: Color(0xff9debd3),
              ),
            ),
          ),
          Transform.translate(
            offset: const Offset(-4, 3),
            child: Transform.rotate(
              angle: -.11,
              child: Stack(
                alignment: Alignment.center,
                children: [
                  ShaderMask(
                    shaderCallback: (rect) => const LinearGradient(
                      begin: Alignment.topLeft,
                      end: Alignment.bottomRight,
                      colors: [Color(0xff22c897), green],
                    ).createShader(rect),
                    child: const Icon(
                      Icons.chat_bubble_rounded,
                      size: 76,
                      color: Colors.white,
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.only(bottom: 9),
                    child: Icon(
                      voice ? Icons.graphic_eq_rounded : Icons.tag_rounded,
                      size: 36,
                      color: Colors.white,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    ),
  );

  Widget get emojiMenu => PopupMenuButton<String>(
    tooltip: 'Добавить эмодзи',
    icon: const Icon(Icons.sentiment_satisfied_alt_rounded, color: muted),
    color: Colors.white,
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
    onSelected: insertEmoji,
    itemBuilder: (context) => [
      PopupMenuItem<String>(
        enabled: false,
        padding: const EdgeInsets.symmetric(horizontal: 8),
        child: SizedBox(
          width: 240,
          child: Wrap(
            children: [
              for (final emoji in emojis)
                IconButton(
                  onPressed: () => Navigator.pop(context, emoji),
                  icon: Text(emoji, style: const TextStyle(fontSize: 19)),
                  constraints: const BoxConstraints.tightFor(
                    width: 40,
                    height: 40,
                  ),
                  padding: EdgeInsets.zero,
                ),
            ],
          ),
        ),
      ),
    ],
  );

  Widget access() {
    final summary = !private
        ? 'Доступен всем на сервере'
        : selected.isEmpty
        ? 'Только вы'
        : 'Вы и выбранные участники (${selected.length})';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: () => setState(() => private = !private),
          child: Row(
            children: [
              AnimatedContainer(
                duration: motion,
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: private ? mint : rail,
                  borderRadius: BorderRadius.circular(13),
                ),
                child: swap(
                  Icon(
                    private ? Icons.lock_rounded : Icons.lock_open_rounded,
                    key: ValueKey(private),
                    color: private ? green : muted,
                    size: 20,
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Приватный канал', style: heading),
                    const SizedBox(height: 2),
                    AnimatedSwitcher(
                      duration: motion,
                      layoutBuilder: (current, previous) => Stack(
                        alignment: Alignment.centerLeft,
                        children: [...previous, ?current],
                      ),
                      child: Text(
                        summary,
                        key: ValueKey(summary),
                        style: caption,
                      ),
                    ),
                  ],
                ),
              ),
              Switch.adaptive(
                value: private,
                onChanged: (v) => setState(() => private = v),
              ),
            ],
          ),
        ),
        AnimatedSize(
          duration: motion,
          curve: Curves.easeOutCubic,
          alignment: Alignment.topCenter,
          child: private && widget.members.isNotEmpty
              ? Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const SizedBox(height: 14),
                    const Text('Добавить участников', style: caption),
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxHeight: 160),
                      child: ListView.builder(
                        shrinkWrap: true,
                        primary: false,
                        itemCount: widget.members.length,
                        itemBuilder: (_, index) {
                          final member = widget.members[index];
                          return CheckboxListTile(
                            checkboxShape: const CircleBorder(),
                            key: ValueKey(member.id),
                            contentPadding: EdgeInsets.zero,
                            dense: true,
                            secondary: Avatar(member.name, size: 30),
                            title: Text(member.name),
                            value: selected.contains(member.id),
                            onChanged: (v) => setState(() {
                              if (v!) {
                                selected.add(member.id);
                              } else {
                                selected.remove(member.id);
                              }
                            }),
                          );
                        },
                      ),
                    ),
                  ],
                )
              : const SizedBox.shrink(),
        ),
      ],
    );
  }

  Widget form() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Stack(
        alignment: Alignment.topCenter,
        children: [
          emblem(),
          Align(
            alignment: Alignment.topRight,
            child: IconButton(
              tooltip: 'Закрыть',
              style: IconButton.styleFrom(
                backgroundColor: Colors.white70,
                minimumSize: const Size.square(34),
              ),
              onPressed: busy ? null : () => Navigator.pop(context),
              icon: const Icon(Icons.close_rounded, color: muted, size: 20),
            ),
          ),
        ],
      ),
      const SizedBox(height: 8),
      const Text(
        'Создать канал',
        textAlign: TextAlign.center,
        style: TextStyle(
          color: ink,
          fontSize: 24,
          fontWeight: FontWeight.w800,
          letterSpacing: -.65,
        ),
      ),
      const SizedBox(height: 6),
      AnimatedSwitcher(
        duration: motion,
        child: Text(
          voice
              ? 'Общайтесь голосом в реальном времени'
              : 'Обменивайтесь сообщениями и медиа',
          key: ValueKey(kind),
          textAlign: TextAlign.center,
          style: caption.copyWith(fontSize: 14),
        ),
      ),
      const SizedBox(height: 20),
      typePicker(),
      const SizedBox(height: 20),
      const Text('Название канала', style: heading),
      const SizedBox(height: 8),
      TextField(
        key: const Key('channel-name'),
        controller: name,
        focusNode: focus,
        autofocus: true,
        enabled: !busy,
        maxLength: 80,
        onSubmitted: (_) => submit(),
        onChanged: (_) => setState(() => error = null),
        decoration: InputDecoration(
          hintStyle: const TextStyle(color: Color(0xff89959f)),
          prefixIcon: swap(
            Icon(
              voice ? Icons.volume_up_outlined : Icons.tag_rounded,
              key: ValueKey(kind),
              color: muted,
              size: 20,
            ),
          ),
          suffixIcon: emojiMenu,
          hintText: voice ? 'Игровая комната' : 'новый-канал',
          counterText: '',
          errorText: name.text.trim().runes.length > 80
              ? 'В названии может быть до 80 символов.'
              : null,
        ),
      ),
      const SizedBox(height: 20),
      access(),
      if (error != null)
        Padding(
          padding: const EdgeInsets.only(top: 12),
          child: Semantics(
            liveRegion: true,
            child: Text(error!, style: const TextStyle(color: red)),
          ),
        ),
    ],
  );

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: !busy,
      child: Dialog(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(26)),
        constraints: const BoxConstraints(maxWidth: 450),
        clipBehavior: Clip.antiAlias,
        child: DecoratedBox(
          decoration: const BoxDecoration(
            gradient: RadialGradient(
              center: Alignment(0, -1),
              radius: .55,
              colors: [mint, Colors.white],
            ),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Flexible(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(24, 18, 24, 12),
                  child: AbsorbPointer(absorbing: busy, child: form()),
                ),
              ),

              Padding(
                padding: const EdgeInsets.fromLTRB(24, 12, 24, 22),
                child: Row(
                  children: [
                    Flexible(
                      flex: 2,
                      fit: FlexFit.tight,
                      child: TextButton(
                        style: TextButton.styleFrom(
                          backgroundColor: rail,
                          foregroundColor: muted,
                          minimumSize: const Size(0, 48),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(15),
                          ),
                        ).copyWith(overlayColor: actionOverlay),
                        onPressed: busy ? null : () => Navigator.pop(context),
                        child: const Text(
                          'Отмена',
                          style: TextStyle(fontWeight: FontWeight.w600),
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      flex: 3,
                      child: FilledButton(
                        key: const Key('create-channel'),
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 48),
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                          disabledBackgroundColor: mint,
                          disabledForegroundColor: const Color(0xff578073),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(15),
                          ),
                        ),
                        onPressed: valid && !busy ? submit : null,
                        child: busy
                            ? const SizedBox.square(
                                dimension: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : const Text(
                                'Создать канал',
                                textAlign: TextAlign.center,
                                style: TextStyle(fontWeight: FontWeight.w700),
                              ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
