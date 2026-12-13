import 'package:material_ui/material_ui.dart';

import 'style.dart';

Future<T?> showSpaceDialog<T>(
  BuildContext context, {
  required String barrierLabel,
  required WidgetBuilder builder,
}) {
  final reduceMotion = MediaQuery.disableAnimationsOf(context);
  return showGeneralDialog<T>(
    context: context,
    barrierDismissible: false,
    barrierLabel: barrierLabel,
    barrierColor: ink.withValues(alpha: .32),
    transitionDuration: reduceMotion
        ? Duration.zero
        : const Duration(milliseconds: 220),
    pageBuilder: (context, _, _) => SafeArea(child: builder(context)),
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
