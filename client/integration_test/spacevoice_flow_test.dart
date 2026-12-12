import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart' show Dialog;
import 'package:spacevoice/main.dart' as app;
import 'package:spacevoice/src/api.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('registers, joins a group, chats and connects to LiveKit', (
    tester,
  ) async {
    final stamp = DateTime.now().microsecondsSinceEpoch;
    final password = 'spacevoice-test-password';
    final group = 'Лесной штаб $stamp';
    final partner = SpaceVoiceApi();
    addTearDown(partner.close);
    final email = 'partner-$stamp@example.test';
    await partner.register(email, password, 'Сова');
    await partner.login(email, password);
    final space = await partner.createSpace(group);
    final invite = await partner.createInvite(space.id);

    app.main();
    await waitFor(tester, find.text('Зарегистрироваться'));
    await tester.tap(find.text('Зарегистрироваться'));
    await tester.pump();
    await tester.enterText(find.byKey(const Key('display-name')), 'Лис');
    await tester.enterText(
      find.byKey(const Key('email')),
      'fox-$stamp@example.test',
    );
    await tester.enterText(find.byKey(const Key('password')), password);
    await tester.tap(find.byKey(const Key('submit-auth')));
    await waitFor(tester, find.text('Присоединиться к серверу'));
    final addGroup = find.byTooltip('Добавить сервер');
    final openSidebar = find.byTooltip('Открыть каналы');
    if (openSidebar.evaluate().isNotEmpty) {
      await tester.tap(openSidebar);
      await tester.pumpAndSettle();
    }
    await tester.tap(addGroup);
    await tester.pumpAndSettle();
    await tester.tap(
      find.descendant(
        of: find.byType(Dialog),
        matching: find.text('Присоединиться к серверу'),
      ),
    );
    await waitFor(tester, find.byKey(const Key('dialog-input')));
    await tester.enterText(find.byKey(const Key('dialog-input')), invite);
    await tester.tap(find.text('Вступить'));
    await waitFor(tester, find.byKey(const Key('message-input')));

    final reply = 'Всем привет, я в чате';
    await tester.enterText(find.byKey(const Key('message-input')), reply);
    await tester.tap(find.byKey(const Key('send-message')));
    await waitFor(tester, find.text(reply));
    final text = (await partner.channels(space.id))
        .firstWhere((channel) => !channel.isVoice);
    expect((await partner.messages(text.id)).last.text, reply);
    await partner.send(
      text.id,
      'Ответ по WebSocket',
      'a82e1928-24c1-4c33-862b-1274c9228f03',
    );
    await waitFor(tester, find.text('Ответ по WebSocket'));

    final voiceChannel = find.text('Голосовая');
    if (voiceChannel.evaluate().isEmpty) {
      await tester.tap(find.byTooltip('Открыть каналы'));
      await waitFor(tester, voiceChannel);
    }
    await tester.tap(voiceChannel.first);
    await waitFor(tester, find.text('Голос подключён'));
    expect(find.byTooltip('Включить микрофон'), findsOneWidget);
    await tester.tap(find.byTooltip('Покинуть голосовой канал'));
    await tester.pump();
    expect(find.byKey(const Key('voice-controls')), findsNothing);
  }, skip: kIsWeb);
}

Future<void> waitFor(WidgetTester tester, Finder target) async {
  final deadline = DateTime.now().add(const Duration(seconds: 20));
  while (DateTime.now().isBefore(deadline)) {
    await tester.pump(const Duration(milliseconds: 100));
    if (target.evaluate().isNotEmpty) return;
  }
  expect(target, findsWidgets);
}
