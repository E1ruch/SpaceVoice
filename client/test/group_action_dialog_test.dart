import 'dart:ui' as ui;

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:spacevoice/src/api.dart';
import 'package:spacevoice/src/group_action_dialog.dart';
import 'package:spacevoice/src/style.dart';
import 'package:spacevoice/src/server_logo.dart';

Future<void> open(
  WidgetTester tester,
  ServerSubmit submit, {
  bool reduced = false,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      theme: spaceVoiceTheme(),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(disableAnimations: reduced),
        child: child!,
      ),
      home: Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () => showGroupActionDialog(context, submit: submit),
            child: const Text('Открыть'),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('Открыть'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'creation preserves draft on Back, rejects blank and trims name',
    (tester) async {
      String? name;
      await open(tester, (action, value, logo) async {
        expect(action, GroupAction.create);
        expect(logo, isNull);
        name = value;
        return 'server';
      });
      expect(find.text('Создайте свой сервер'), findsOneWidget);
      expect(find.byIcon(Icons.satellite_alt_rounded), findsOneWidget);
      await tester.tap(find.text('Создать'));
      await tester.pumpAndSettle();
      expect(find.text('Загрузить логотип'), findsNothing);
      expect(find.byTooltip('Выбрать логотип'), findsOneWidget);
      await tester.enterText(find.byType(TextField), '   ');
      await tester.pump();
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNull,
      );
      await tester.enterText(find.byType(TextField), '  Орбита  ');
      await tester.tap(find.text('Назад'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Создать'));
      await tester.pumpAndSettle();
      expect(find.text('  Орбита  '), findsOneWidget);
      await tester.tap(find.text('Создать сервер'));
      await tester.pumpAndSettle();
      expect(name, 'Орбита');
      expect(find.byType(Dialog), findsNothing);
    },
  );

  testWidgets('join shows error and allows retry', (tester) async {
    await open(tester, (action, value, logo) async {
      expect(action, GroupAction.join);
      if (value == 'bad') throw const ApiException(404, 'invite_not_found');
      expect(value, 'code');
      return 'joined';
    });
    await tester.tap(find.text('Присоединиться к серверу'));
    await tester.pumpAndSettle();
    for (final code in ['bad', 'code']) {
      await tester.enterText(find.byType(TextField), code);
      await tester.pump();
      await tester.tap(find.text('Вступить'));
      await tester.pumpAndSettle();
      if (code == 'bad') {
        expect(find.textContaining('Приглашение истекло'), findsOneWidget);
      }
    }
    expect(find.byType(Dialog), findsNothing);
  });

  testWidgets('narrow dialog supports reduced motion and Escape', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 400));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await open(tester, (_, _, _) async => 'unused', reduced: true);
    expect(
      find.ancestor(
        of: find.byType(Dialog),
        matching: find.byType(ScaleTransition),
      ),
      findsNothing,
    );
    await tester.ensureVisible(find.text('Присоединиться к серверу'));
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.byType(Dialog), findsNothing);
  });

  test('logo smaller than 96px fills the entire thumbnail', () async {
    final recorder = ui.PictureRecorder();
    ui.Canvas(recorder).drawColor(const ui.Color(0xff008866), ui.BlendMode.src);
    final small = await recorder.endRecording().toImage(32, 16);
    final bytes = await small.toByteData(format: ui.ImageByteFormat.png);
    small.dispose();
    final result = await thumbnail(Uint8List.sublistView(bytes!));
    final codec = await ui.instantiateImageCodec(result);
    final image = (await codec.getNextFrame()).image;
    final pixels = await image.toByteData();
    expect(pixels!.getUint8(3), 255);
    expect(pixels.getUint8(pixels.lengthInBytes - 1), 255);
    image.dispose();
    codec.dispose();
  });

  test('logo converts a JPEG and can reprocess the resulting PNG', () async {
    final src = await rootBundle.load('assets/forest-banner.jpg');
    final png = await thumbnail(src.buffer.asUint8List());
    final codec = await ui.instantiateImageCodec(png);
    final frame = await codec.getNextFrame();
    expect(frame.image.width, 96);
    expect(frame.image.height, 96);
    frame.image.dispose();
    codec.dispose();
    expect(png.length, lessThan(5 * 1024 * 1024));
    final reloaded = await thumbnail(png);
    expect(reloaded.take(4), [137, 80, 78, 71]);
  });

  test(
    'logo errors distinguish unsupported format, corrupt PNG and size',
    () async {
      await expectLater(thumbnail(Uint8List(20)), throwsA(LogoError.format));
      await expectLater(
        thumbnail(Uint8List.fromList([137, 80, 78, 71, 13, 10, 26, 10])),
        throwsA(LogoError.decode),
      );
      await expectLater(
        thumbnail(Uint8List(5 * 1024 * 1024 + 1)),
        throwsA(LogoError.size),
      );
    },
  );
}
