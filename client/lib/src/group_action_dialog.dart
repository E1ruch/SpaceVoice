import 'dart:typed_data';

import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'server_logo.dart';
import 'style.dart';

enum GroupAction { menu, create, join }

typedef ServerSubmit = Future<String> Function(
  GroupAction action,
  String value,
  Uint8List? logo,
);

Future<String?> showGroupActionDialog(
  BuildContext context, {
  required ServerSubmit submit,
  GroupAction initial = GroupAction.menu,
}) {
  final reduceMotion = MediaQuery.disableAnimationsOf(context);
  return showGeneralDialog<String>(
    context: context,
    barrierDismissible: false,
    barrierLabel: 'Закрыть окно добавления сервера',
    barrierColor: ink.withValues(alpha: .32),
    transitionDuration: reduceMotion
        ? Duration.zero
        : const Duration(milliseconds: 220),
    pageBuilder: (context, _, _) => SafeArea(
      child: _GroupActionDialog(initial: initial, submit: submit),
    ),
    transitionBuilder: (context, animation, _, child) {
      if (reduceMotion) return child;
      final progress = animation.drive(CurveTween(curve: Curves.easeOutCubic));
      return FadeTransition(
        opacity: progress,
        child: SlideTransition(
          position: progress.drive(
            Tween<Offset>(begin: const Offset(0, .018), end: Offset.zero),
          ),
          child: ScaleTransition(
            scale: progress.drive(Tween<double>(begin: .97, end: 1)),
            child: child,
          ),
        ),
      );
    },
  );
}

class _GroupActionDialog extends StatefulWidget {
  const _GroupActionDialog({required this.initial, required this.submit});
  final GroupAction initial;
  final ServerSubmit submit;
  @override
  State<_GroupActionDialog> createState() => _GroupActionDialogState();
}

class _GroupActionDialogState extends State<_GroupActionDialog> {
  late GroupAction step = widget.initial;
  final name = TextEditingController();
  final code = TextEditingController();
  Uint8List? logo;
  String? error;
  bool busy = false;

  @override
  void dispose() {
    name.dispose();
    code.dispose();
    super.dispose();
  }

  void go(GroupAction next) {
    if (busy) return;
    setState(() {
      step = next;
      error = null;
    });
  }

  void close() {
    if (!busy) Navigator.pop(context);
  }

  Future<void> chooseLogo() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final bytes = await pickServerLogo();
      if (mounted && bytes != null) logo = bytes;
    } on LogoError catch (e) {
      error = e.message;
    } catch (_) {
      error = 'Не удалось прочитать файл. Попробуйте выбрать его ещё раз.';
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> submit() async {
    final create = step == GroupAction.create;
    final value = (create ? name : code).text.trim();
    if (busy || value.isEmpty) return;
    if (create && value.runes.length > 80) {
      setState(() => error = 'Название должно содержать до 80 символов.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final id = await widget.submit(step, value, create ? logo : null);
      if (mounted) Navigator.pop(context, id);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          busy = false;
          error = e.label;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final menu = step == GroupAction.menu;
    final motion = !MediaQuery.disableAnimationsOf(context);
    return PopScope(
      canPop: !busy,
      child: CallbackShortcuts(
        bindings: {const SingleActivator(LogicalKeyboardKey.escape): close},
        child: Focus(
          autofocus: true,
          skipTraversal: true,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: close,
            child: Dialog(
              backgroundColor: Colors.white,
              surfaceTintColor: Colors.transparent,
              shadowColor: ink.withValues(alpha: .14),
              elevation: 12,
              insetPadding: const EdgeInsets.symmetric(
                horizontal: 16,
                vertical: 14,
              ),
              constraints: const BoxConstraints(maxWidth: 432),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(22),
              ),
              clipBehavior: Clip.antiAlias,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () {},
                child: SingleChildScrollView(
                  key: ValueKey(step),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(12, 10, 10, 0),
                        child: Row(
                          children: [
                            if (!menu)
                              TextButton.icon(
                                onPressed: busy
                                    ? null
                                    : () => go(GroupAction.menu),
                                icon: const Icon(
                                  Icons.arrow_back_rounded,
                                  size: 19,
                                ),
                                label: const Text('Назад'),
                              ),
                            const Spacer(),
                            IconButton(
                              onPressed: busy ? null : close,
                              tooltip: 'Закрыть',
                              icon: const Icon(
                                Icons.close_rounded,
                                size: 21,
                                color: muted,
                              ),
                            ),
                          ],
                        ),
                      ),
                      TweenAnimationBuilder<double>(
                        duration: motion
                            ? const Duration(milliseconds: 210)
                            : Duration.zero,
                        tween: Tween(begin: motion ? 0 : 1, end: 1),
                        curve: Curves.easeOutCubic,
                        builder: (_, v, child) => Opacity(
                          opacity: v,
                          child: Transform.translate(
                            offset: Offset(0, 8 * (1 - v)),
                            child: child,
                          ),
                        ),
                        child: menu ? intro() : form(),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget title(String text) => Semantics(
    header: true,
    namesRoute: true,
    child: Text(
      text,
      textAlign: TextAlign.center,
      style: const TextStyle(
        color: ink,
        fontSize: 24,
        height: 1.2,
        fontWeight: FontWeight.w800,
        letterSpacing: -.65,
      ),
    ),
  );

  Widget intro() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(28, 0, 28, 26),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const _CommunityMark(),
            const SizedBox(height: 16),
            title('Создайте свой сервер'),
            const SizedBox(height: 10),
            const Text(
              'Ваш сервер — место, где вы можете общаться с друзьями и строить своё сообщество.',
              textAlign: TextAlign.center,
              style: TextStyle(color: muted, fontSize: 15, height: 1.45),
            ),
            const SizedBox(height: 22),
            FilledButton(
              onPressed: () => go(GroupAction.create),
              child: const Text('Создать'),
            ),
          ],
        ),
      ),
      Container(
        padding: const EdgeInsets.fromLTRB(28, 21, 28, 24),
        decoration: const BoxDecoration(
          color: canvas,
          border: Border(top: BorderSide(color: line)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'У вас уже есть приглашение?',
              textAlign: TextAlign.center,
              style: TextStyle(
                color: ink,
                fontSize: 16,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 14),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                backgroundColor: Colors.white,
                minimumSize: const Size(0, 44),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
              ),
              onPressed: () => go(GroupAction.join),
              icon: const Icon(Icons.link_rounded, size: 20),
              label: const Text(
                'Присоединиться к серверу',
                textAlign: TextAlign.center,
              ),
            ),
          ],
        ),
      ),
    ],
  );

  Widget form() {
    final create = step == GroupAction.create;
    final controller = create ? name : code;
    return Padding(
      padding: const EdgeInsets.fromLTRB(26, 6, 26, 26),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (!create)
            const Center(
              child: CircleAvatar(
                radius: 30,
                backgroundColor: mint,
                child: Icon(Icons.link_rounded, size: 32, color: green),
              ),
            ),
          if (!create) const SizedBox(height: 18),
          title(create ? 'Настройте свой сервер' : 'Присоединиться к серверу'),
          if (create) ...[
            const SizedBox(height: 20),
            Center(
              child: Tooltip(
                message: logo == null ? 'Выбрать логотип' : 'Заменить логотип',
                child: Stack(
                  clipBehavior: Clip.none,
                  children: [
                    Material(
                      color: mint,
                      borderRadius: BorderRadius.circular(26),
                      clipBehavior: Clip.antiAlias,
                      child: InkWell(
                        onTap: busy ? null : chooseLogo,
                        child: SizedBox.square(
                          dimension: 86,
                          child: logo != null
                              ? Image.memory(logo!, fit: BoxFit.cover)
                              : ValueListenableBuilder(
                                  valueListenable: name,
                                  builder: (_, v, _) => v.text.trim().isEmpty
                                      ? const Icon(
                                          Icons.add_a_photo_outlined,
                                          color: green,
                                          size: 32,
                                        )
                                      : Avatar(v.text, size: 86),
                                ),
                        ),
                      ),
                    ),
                    Positioned(
                      right: -4,
                      bottom: -4,
                      child: IgnorePointer(
                        child: Container(
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: green,
                            border: Border.all(color: Colors.white, width: 3),
                          ),
                          padding: const EdgeInsets.all(5),
                          child: Icon(
                            logo == null
                                ? Icons.add_rounded
                                : Icons.edit_rounded,
                            size: 16,
                            color: Colors.white,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            if (logo != null)
              Center(
                child: TextButton(
                  onPressed: busy
                      ? null
                      : () => setState(() {
                          logo = null;
                          error = null;
                        }),
                  child: const Text('Удалить', style: TextStyle(color: red)),
                ),
              )
            else
              const SizedBox(height: 14),
            const Text(
              'PNG или JPEG до 5 МБ · Необязательно',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: muted),
            ),
          ] else ...[
            const SizedBox(height: 10),
            const Text(
              'Введите код приглашения, который вам отправили.',
              textAlign: TextAlign.center,
              style: TextStyle(color: muted, height: 1.4),
            ),
          ],
          const SizedBox(height: 22),
          Text(
            create ? 'Название сервера' : 'Код приглашения',
            style: const TextStyle(
              fontWeight: FontWeight.w700,
              fontSize: 14,
              color: ink,
            ),
          ),
          const SizedBox(height: 8),
          TextField(
            key: const Key('dialog-input'),
            controller: controller,
            autofocus: true,
            enabled: !busy,
            maxLength: create ? 80 : 100,
            decoration: InputDecoration(
              counterText: '',
              hintText: create ? 'Например, Лесной штаб' : 'Вставьте код',
            ),
            onChanged: (_) {
              if (error != null) setState(() => error = null);
            },
            onSubmitted: (_) => submit(),
          ),
          if (error != null)
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Semantics(
                liveRegion: true,
                child: Text(error!, style: const TextStyle(color: red)),
              ),
            ),
          const SizedBox(height: 22),
          ValueListenableBuilder(
            valueListenable: controller,
            builder: (_, v, _) => FilledButton(
              onPressed: busy || v.text.trim().isEmpty ? null : submit,
              child: busy
                  ? const SizedBox.square(
                      dimension: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : Text(create ? 'Создать сервер' : 'Вступить'),
            ),
          ),
        ],
      ),
    );
  }
}

class _CommunityMark extends StatelessWidget {
  const _CommunityMark();
  @override
  Widget build(BuildContext context) {
    final reduced = MediaQuery.disableAnimationsOf(context);
    return ExcludeSemantics(
      child: SizedBox(
        height: 104,
        child: TweenAnimationBuilder<double>(
          duration: reduced ? Duration.zero : const Duration(milliseconds: 950),
          tween: Tween(begin: reduced ? 1 : 0, end: 1),
          builder: (_, t, _) {
            final entry = Curves.easeOutBack.transform(t);
            Widget person(double x, double y, Color bg, Color fg) {
              return Transform.translate(
                offset: Offset(x * (1.55 - .55 * entry), y * entry),
                child: Transform.scale(
                  scale: entry,
                  child: Container(
                    width: 35,
                    height: 35,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: bg,
                      border: Border.all(color: Colors.white, width: 3),
                    ),
                    child: Icon(Icons.person_rounded, size: 21, color: fg),
                  ),
                ),
              );
            }

            return Stack(
              alignment: Alignment.center,
              children: [
                Container(
                  width: 166,
                  height: 80,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(80),
                    border: Border.all(color: mint, width: 2),
                  ),
                ),
                Container(
                  width: 104,
                  height: 104,
                  decoration: const BoxDecoration(
                    color: mint,
                    shape: BoxShape.circle,
                  ),
                ),
                Transform.rotate(
                  angle: -.35 * (1 - entry),
                  child: Transform.scale(
                    scale: .8 + .2 * entry,
                    child: Container(
                      width: 66,
                      height: 66,
                      decoration: BoxDecoration(
                        color: green,
                        borderRadius: BorderRadius.circular(21),
                      ),
                      child: const Icon(
                        Icons.satellite_alt_rounded,
                        color: Colors.white,
                        size: 36,
                      ),
                    ),
                  ),
                ),
                person(
                  -72,
                  -18,
                  const Color(0xffeee7fb),
                  const Color(0xff584181),
                ),
                person(
                  72,
                  17,
                  const Color(0xffffebd4),
                  const Color(0xff844b24),
                ),
                person(
                  -51,
                  32,
                  const Color(0xffe2edf9),
                  const Color(0xff315384),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}
