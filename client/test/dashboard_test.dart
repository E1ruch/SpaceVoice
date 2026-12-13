import 'package:flutter/gestures.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:spacevoice/src/api.dart';
import 'package:spacevoice/src/dashboard.dart';
import 'package:spacevoice/src/models.dart';
import 'package:spacevoice/src/style.dart';

class DemoApi extends SpaceVoiceApi {
  @override
  Future<List<Space>> spaces() async => [
    const Space('s', 'DEV', 'owner'),
    const Space('b', 'Игротека', 'member'),
    const Space('c', 'Команда', 'owner'),
  ];
  @override
  Future<List<Channel>> channels(String spaceId) async => [
    Channel('t', spaceId, 'общий', 'text'),
    Channel('n', spaceId, 'новости', 'text'),
    Channel('v', spaceId, 'Голосовая', 'voice'),
    Channel(
      'p',
      spaceId,
      'Для команды разработчиков и тестировщиков',
      'voice',
      isPrivate: true,
    ),
  ];
  @override
  Future<List<Member>> members(String spaceId) async => [
    const Member('a', 'dev', 'owner'),
    const Member('b', 'Алина', 'member'),
    const Member('c', 'Денис', 'member'),
  ];
  @override
  Future<List<Message>> messages(
    String channelId, {
    int? after,
    int? before,
  }) async => [
    Message(
      1,
      'b',
      'Сегодня собираемся в восемь?',
      DateTime(2026, 12, 12, 16, 30),
    ),
    Message(
      2,
      'a',
      'Да, встречаемся в голосовом канале.',
      DateTime(2026, 12, 12, 16, 32),
    ),
    Message(3, 'c', 'Я с вами!', DateTime(2026, 12, 12, 16, 33)),
  ];
  @override
  Never openEvents() => throw const ApiException(0, 'unreachable');
}

Dashboard demoDashboard() => Dashboard(
  api: DemoApi(),
  account: const Account('a', 'dev', 'dev@example.com'),
  onLogout: () async {},
);

void main() {
  testWidgets(
    'sections collapse independently and hover actions preserve selection',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(theme: spaceVoiceTheme(), home: demoDashboard()),
      );
      await tester.pumpAndSettle();
      final text = find.text('Текстовые каналы');
      final voice = find.text('Голосовые каналы');
      await tester.tap(text);
      await tester.pumpAndSettle();
      expect(find.text('новости'), findsNothing);
      expect(find.text('Голосовая'), findsOneWidget);
      expect(find.text('Написать в #общий'), findsOneWidget);
      await tester.tap(voice);
      await tester.tap(text);
      await tester.pumpAndSettle();
      expect(find.text('Голосовая'), findsNothing);
      final settings = find.byTooltip('Настройки канала');
      expect(settings, findsNothing);
      final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
      await mouse.addPointer();
      addTearDown(mouse.removePointer);
      await mouse.moveTo(tester.getCenter(find.text('новости')));
      await tester.pumpAndSettle();
      expect(find.byTooltip('Пригласить на сервер'), findsOneWidget);
      await tester.tap(settings);
      await tester.pumpAndSettle();
      expect(find.text('Сохранить'), findsOneWidget);
      await tester.tap(find.text('Отмена'));
      await mouse.moveTo(Offset.zero);
      await tester.pumpAndSettle();
      expect(find.text('Написать в #общий'), findsOneWidget);
      expect(settings, findsNothing);
      await tester.tap(voice);
      await tester.pumpAndSettle();
      await tester.longPress(find.byKey(const ValueKey('p')));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Добавить участника'));
      await tester.pumpAndSettle();
      expect(find.text('Выберите участника'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets(
    'dashboard switches channels and keeps navigation accessible at small widths',
    (tester) async {
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.binding.setSurfaceSize(const Size(1280, 720));
      await tester.pumpWidget(
        MaterialApp(theme: spaceVoiceTheme(), home: demoDashboard()),
      );
      await tester.pumpAndSettle();
      final addVoice = find.byTooltip('Добавить голосовой канал');
      final ink = tester.widget<InkWell>(
        find.descendant(of: addVoice, matching: find.byType(InkWell)),
      );
      for (final state in [WidgetState.hovered, WidgetState.pressed]) {
        expect(ink.overlayColor!.resolve({state}), Colors.transparent);
      }
      final panel = find.byKey(const Key('channel-panel'));
      expect(
        tester.widget<Material>(panel).borderRadius,
        BorderRadius.circular(20),
      );
      expect(find.text('Участники'), findsOneWidget);
      expect(
        tester.getCenter(find.byTooltip('Меню аккаунта')).dx,
        greaterThan(1200),
      );
      await tester.tap(find.text('новости'));
      await tester.pumpAndSettle();
      expect(find.text('Написать в #новости'), findsOneWidget);
      final send = find.byKey(const Key('send-message'));
      expect(tester.widget<IconButton>(send).onPressed, isNull);
      await tester.enterText(find.byKey(const Key('message-input')), 'Привет');
      await tester.pumpAndSettle();
      expect(tester.widget<IconButton>(send).onPressed, isNotNull);
      for (final width in [900.0, 320.0]) {
        await tester.binding.setSurfaceSize(Size(width, 580));
        await tester.pumpAndSettle();
        expect(find.byTooltip('Открыть участников'), findsOneWidget);
        expect(tester.takeException(), isNull);
      }
      await tester.tap(find.byTooltip('Открыть каналы'));
      await tester.pumpAndSettle();
      expect(panel, findsOneWidget);
      await tester.tap(find.byTooltip('Добавить текстовый канал'));
      await tester.pumpAndSettle();
      expect(find.text('Приватный канал'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
