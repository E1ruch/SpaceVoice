import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:spacevoice/src/api.dart';
import 'package:spacevoice/src/channel_dialog.dart';
import 'package:spacevoice/src/models.dart';
import 'package:spacevoice/src/space_dialog.dart';
import 'package:spacevoice/src/style.dart';

Future<void> open(
  WidgetTester tester,
  String kind,
  CreateChannel create,
) async {
  await tester.pumpWidget(
    MaterialApp(
      theme: spaceVoiceTheme(),
      home: Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () => showSpaceDialog<Channel>(
              context,
              barrierLabel: 'Закрыть окно создания канала',
              builder: (_) => ChannelDialog(
                initialKind: kind,
                members: const [Member('m', 'Лис', 'member')],
                create: create,
              ),
            ),
            child: const Text('Открыть'),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('Открыть'));
  await tester.pumpAndSettle();
}

Future<void> tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  final submit = find.byKey(const Key('create-channel'));
  testWidgets('channel labels stay free of underlines during selection', (
    tester,
  ) async {
    await open(tester, 'text', (_, _, _, _) async => fail('unexpected submit'));
    void checkLabels() {
      for (final label in ['Текст', 'Голос']) {
        final style = DefaultTextStyle.of(tester.element(find.text(label)))
            .style;
        expect(style.decoration ?? TextDecoration.none, TextDecoration.none);
      }
    }

    checkLabels();
    await tester.tap(find.text('Голос'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 130));
    checkLabels();
    await tester.pumpAndSettle();
    checkLabels();
  });

  testWidgets('text plus, switch to voice, emoji, private member', (
    tester,
  ) async {
    var created = false;
    await open(tester, 'text', (name, type, priv, ids) async {
      expect(name, 'Штаб🎮');
      expect(type, 'voice');
      expect(priv, isTrue);
      expect(ids, ['m']);
      created = true;
      return Channel('c', 's', name, type, isPrivate: priv);
    });
    expect(find.text('Форум'), findsNothing);
    expect(find.text('новый-канал'), findsOneWidget);
    expect(tester.widget<FilledButton>(submit).onPressed, isNull);
    await tap(tester, find.text('Голос'));
    expect(find.text('Игровая комната'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'Штаб');
    await tap(tester, find.byTooltip('Добавить эмодзи'));
    await tap(tester, find.text('🎮'));
    await tap(tester, find.byType(Switch));
    await tap(tester, find.text('Лис'));
    await tap(tester, submit);
    expect(created, isTrue);
    expect(find.byType(ChannelDialog), findsNothing);
  });
  testWidgets('voice plus, owner only, duplicate and retry as public', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(340, 570));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    var attempts = 0;
    await open(tester, 'voice', (name, type, priv, ids) async {
      expect(type, 'voice');
      expect(ids, isEmpty);
      attempts++;
      if (attempts == 1) {
        expect(priv, isTrue);
        throw const ApiException(409, 'channel_exists');
      }
      expect(priv, isFalse);
      return Channel('c', 's', name, type);
    });
    expect(find.text('Игровая комната'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'Комната');
    await tap(tester, find.byType(Switch));
    expect(find.text('Роль «Участник»'), findsNothing);
    expect(find.text('Только вы'), findsOneWidget);
    await tap(tester, submit);
    expect(find.text('Канал с таким названием уже есть.'), findsOneWidget);
    await tap(tester, find.byType(Switch));
    await tap(tester, submit);
    expect(attempts, 2);
  });
  testWidgets('cancel keeps server unchanged', (tester) async {
    await open(tester, 'text', (_, _, _, _) async => fail('unexpected submit'));
    await tap(tester, find.text('Отмена'));
    expect(find.byType(ChannelDialog), findsNothing);
  });
}
