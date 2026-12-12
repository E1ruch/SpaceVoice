import 'package:material_ui/material_ui.dart';

import 'src/api.dart';
import 'src/auth_screen.dart';
import 'src/dashboard.dart';
import 'src/models.dart';
import 'src/style.dart';

void main() => runApp(const SpaceVoiceApp());

class SpaceVoiceApp extends StatefulWidget {
  const SpaceVoiceApp({super.key});

  @override
  State<SpaceVoiceApp> createState() => _SpaceVoiceAppState();
}

class _SpaceVoiceAppState extends State<SpaceVoiceApp> {
  final _api = SpaceVoiceApi();
  Account? _account;
  String? _notice;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _api.onSessionExpired = () {
      if (!mounted || _account == null) return;
      setState(() {
        _account = null;
        _notice = 'Сессия истекла. Войдите снова.';
      });
    };
    _restore();
  }

  Future<void> _restore() async {
    try {
      final account = await _api.me();
      if (mounted) setState(() => _account = account);
    } on ApiException catch (error) {
      if (mounted && error.status != 401) setState(() => _notice = error.label);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _logout() async {
    await _api.logout();
    if (mounted) {
      setState(() {
        _account = null;
        _notice = null;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final account = _account;
    return MaterialApp(
      title: 'SpaceVoice',
      debugShowCheckedModeBanner: false,
      theme: spaceVoiceTheme(),
      home: _loading
          ? const Scaffold(body: Center(child: CircularProgressIndicator()))
          : account == null
          ? AuthScreen(
              api: _api,
              notice: _notice,
              onLogin: (account) => setState(() {
                _account = account;
                _notice = null;
              }),
            )
          : Dashboard(
              key: ValueKey(account.id),
              api: _api,
              account: account,
              onLogout: _logout,
            ),
    );
  }

  @override
  void dispose() {
    _api.close();
    super.dispose();
  }
}
