import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:spacevoice/src/design_system/icons.dart';
import 'package:spacevoice/src/group_action_dialog.dart';

void main() {
  testWidgets('group chooser animates and returns the selected action', (
    tester,
  ) async {
    GroupAction? result;
    await tester.pumpWidget(launcher((value) => result = value));
    final open = find.text('Открыть');
    await tester.tap(open);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 45));
    final scale = find.ancestor(
      of: find.byType(Dialog),
      matching: find.byType(ScaleTransition),
    );
    expect(tester.widget<ScaleTransition>(scale).scale.value, lessThan(1));
    await tester.pumpAndSettle();
    expect(find.byType(AnimatedActionIcon), findsNWidgets(2));
    await tester.tap(find.text('Создать группу'));
    await tester.pumpAndSettle();
    expect(result, GroupAction.create);

    await tester.tap(open);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Вступить по коду'));
    await tester.pumpAndSettle();
    expect(result, GroupAction.join);
  });

  testWidgets('reduced motion skips the transition and Escape dismisses', (
    tester,
  ) async {
    var dismissed = false;
    await tester.pumpWidget(
      launcher((value) => dismissed = value == null, reduceMotion: true),
    );
    await tester.tap(find.text('Открыть'));
    await tester.pump();
    expect(find.byType(Dialog), findsOneWidget);
    expect(
      find.ancestor(
        of: find.byType(Dialog),
        matching: find.byType(ScaleTransition),
      ),
      findsNothing,
    );
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsNothing);
    expect(dismissed, isTrue);
  });
}

Widget launcher(
  ValueChanged<GroupAction?> result, {
  bool reduceMotion = false,
}) => MaterialApp(
  builder: (context, child) => MediaQuery(
    data: MediaQuery.of(context).copyWith(disableAnimations: reduceMotion),
    child: child!,
  ),
  home: Scaffold(
    body: Builder(
      builder: (context) => TextButton(
        onPressed: () async => result(await showGroupActionDialog(context)),
        child: const Text('Открыть'),
      ),
    ),
  ),
);
