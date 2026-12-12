import 'package:material_ui/material_ui.dart';

import '../style.dart';

abstract final class SpaceIcons {
  static const add = Icons.add_rounded;
  static const close = Icons.close_rounded;
  static const createGroup = Icons.group_add_outlined;
  static const joinGroup = Icons.link_rounded;
}

class AnimatedActionIcon extends StatelessWidget {
  const AnimatedActionIcon(
    this.icon, {
    super.key,
    required this.active,
    this.accented = false,
  });

  final IconData icon;
  final bool active;
  final bool accented;

  @override
  Widget build(BuildContext context) {
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    final duration = reduceMotion
        ? Duration.zero
        : const Duration(milliseconds: 170);
    return AnimatedContainer(
      width: 44,
      height: 44,
      duration: duration,
      curve: Curves.easeOutCubic,
      decoration: BoxDecoration(
        color: active || accented ? mint : rail,
        borderRadius: BorderRadius.circular(13),
      ),
      alignment: Alignment.center,
      child: TweenAnimationBuilder<double>(
        tween: Tween<double>(begin: reduceMotion ? 1 : .82, end: 1),
        duration: reduceMotion
            ? Duration.zero
            : const Duration(milliseconds: 260),
        curve: Curves.easeOutCubic,
        builder: (_, scale, child) =>
            Transform.scale(scale: scale, child: child),
        child: AnimatedRotation(
          turns: active && !reduceMotion ? (accented ? .025 : -.025) : 0,
          duration: duration,
          curve: Curves.easeOutCubic,
          child: AnimatedScale(
            scale: active && !reduceMotion ? 1.09 : 1,
            duration: duration,
            curve: Curves.easeOutCubic,
            child: Icon(icon, size: 23, color: green),
          ),
        ),
      ),
    );
  }
}
