import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:material_ui/material_ui.dart';

import 'design_system/icons.dart';
import 'style.dart';

enum GroupAction { create, join }

Future<GroupAction?> showGroupActionDialog(BuildContext context) {
  final reduceMotion = MediaQuery.disableAnimationsOf(context);
  return showGeneralDialog<GroupAction>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'Закрыть окно добавления группы',
    barrierColor: ink.withValues(alpha: .32),
    transitionDuration: reduceMotion
        ? Duration.zero
        : const Duration(milliseconds: 220),
    pageBuilder: (context, _, _) => SafeArea(
      child: CallbackShortcuts(
        bindings: {
          const SingleActivator(LogicalKeyboardKey.escape): () =>
              Navigator.pop(context),
        },
        child: const Focus(
          autofocus: true,
          skipTraversal: true,
          child: _GroupActionDialog(),
        ),
      ),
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

class _GroupActionDialog extends StatelessWidget {
  const _GroupActionDialog();

  @override
  Widget build(BuildContext context) => Dialog(
    backgroundColor: Colors.white,
    surfaceTintColor: Colors.transparent,
    elevation: 12,
    shadowColor: ink.withValues(alpha: .14),
    insetPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
    constraints: const BoxConstraints(maxWidth: 410),
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22)),
    child: SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(17, 14, 17, 17),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.only(left: 5, bottom: 10),
            child: Row(
              children: [
                Expanded(
                  child: Semantics(
                    namesRoute: true,
                    header: true,
                    child: const Text(
                      'Добавить группу',
                      style: TextStyle(
                        color: ink,
                        fontSize: 21,
                        fontWeight: FontWeight.w800,
                        letterSpacing: -.45,
                      ),
                    ),
                  ),
                ),
                IconButton(
                  onPressed: () => Navigator.pop(context),
                  tooltip: 'Закрыть',
                  icon: const Icon(SpaceIcons.close, size: 20, color: muted),
                ),
              ],
            ),
          ),
          _GroupActionTile(
            icon: SpaceIcons.createGroup,
            title: 'Создать группу',
            description: 'Свои текстовые и голосовые каналы',
            accented: true,
            onTap: () => Navigator.pop(context, GroupAction.create),
          ),
          const SizedBox(height: 8),
          _GroupActionTile(
            icon: SpaceIcons.joinGroup,
            title: 'Вступить по коду',
            description: 'Приглашение от друга',
            onTap: () => Navigator.pop(context, GroupAction.join),
          ),
        ],
      ),
    ),
  );
}

class _GroupActionTile extends StatefulWidget {
  const _GroupActionTile({
    required this.icon,
    required this.title,
    required this.description,
    required this.onTap,
    this.accented = false,
  });

  final IconData icon;
  final String title;
  final String description;
  final VoidCallback onTap;
  final bool accented;

  @override
  State<_GroupActionTile> createState() => _GroupActionTileState();
}

class _GroupActionTileState extends State<_GroupActionTile> {
  bool _hovered = false;
  bool _focused = false;

  @override
  Widget build(BuildContext context) => Material(
    color: Colors.white,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(14),
      side: BorderSide(color: _focused ? green : line),
    ),
    clipBehavior: Clip.antiAlias,
    child: Semantics(
      button: true,
      child: InkWell(
        onTap: widget.onTap,
        onHover: (value) => setState(() => _hovered = value),
        onFocusChange: (value) => setState(() => _focused = value),
        hoverColor: mint.withValues(alpha: .36),
        focusColor: mint.withValues(alpha: .36),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
          child: Row(
            children: [
              AnimatedActionIcon(
                widget.icon,
                active: _hovered || _focused,
                accented: widget.accented,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      widget.title,
                      style: const TextStyle(
                        color: ink,
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      widget.description,
                      style: const TextStyle(color: muted, fontSize: 13),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}
