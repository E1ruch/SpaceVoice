import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'models.dart';
import 'style.dart';

class AuthScreen extends StatefulWidget {
  const AuthScreen({
    super.key,
    required this.api,
    required this.onLogin,
    this.notice,
  });

  final SpaceVoiceApi api;
  final ValueChanged<Account> onLogin;
  final String? notice;

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _name = TextEditingController();
  bool _register = false;
  bool _loading = false;
  bool _showPassword = false;
  String? _error;

  Future<void> _submit() async {
    if (_loading || !_form.currentState!.validate()) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final email = _email.text.trim();
      final password = _password.text;
      if (_register) {
        await widget.api.register(email, password, _name.text.trim());
        if (mounted) setState(() => _register = false);
      }
      final account = await widget.api.login(email, password);
      if (mounted) widget.onLogin(account);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.label);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _switchMode() => setState(() {
    _register = !_register;
    _error = null;
  });

  @override
  Widget build(BuildContext context) => Scaffold(
    body: LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 820;
        return Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1180),
            child: Padding(
              padding: EdgeInsets.all(wide ? 26 : 20),
              child: Row(
                children: [
                  if (wide)
                    Expanded(
                      child: Container(
                        clipBehavior: Clip.antiAlias,
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(26),
                          color: darkGreen,
                        ),
                        child: Stack(
                          fit: StackFit.expand,
                          children: [
                            Image.asset(
                              forestImage,
                              fit: BoxFit.cover,
                              alignment: Alignment.centerRight,
                            ),
                            const DecoratedBox(
                              decoration: BoxDecoration(
                                gradient: LinearGradient(
                                  begin: Alignment.topCenter,
                                  end: Alignment.bottomCenter,
                                  colors: [
                                    Color(0x5303130e),
                                    Colors.transparent,
                                    Color(0xa503130e),
                                  ],
                                ),
                              ),
                            ),
                            const Positioned(
                              top: 32,
                              left: 32,
                              child: Wordmark(light: true),
                            ),
                            const Positioned(
                              left: 32,
                              bottom: 34,
                              right: 28,
                              child: Text(
                                'Соберите друзей\nв голосовом канале',
                                style: TextStyle(
                                  color: Colors.white,
                                  fontSize: 33,
                                  height: 1.12,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  Expanded(
                    child: Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 380),
                        child: SingleChildScrollView(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 20,
                          ),
                          child: _fields(wide),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    ),
  );

  Widget _fields(bool wide) => Form(
    key: _form,
    child: AutofillGroup(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (!wide) ...[const Wordmark(), const SizedBox(height: 36)],
          Text(
            _register ? 'Создайте аккаунт' : 'Вход в SpaceVoice',
            style: const TextStyle(
              fontSize: 30,
              letterSpacing: -1,
              fontWeight: FontWeight.w800,
              color: ink,
            ),
          ),
          const SizedBox(height: 24),
          if (_register) ...[
            TextFormField(
              key: const Key('display-name'),
              controller: _name,
              autofillHints: const [AutofillHints.nickname],
              maxLength: 40,
              textInputAction: TextInputAction.next,
              decoration: const InputDecoration(
                labelText: 'Имя в SpaceVoice',
                counterText: '',
              ),
              validator: (value) =>
                  value == null || value.trim().isEmpty ? 'Введите имя' : null,
            ),
            const SizedBox(height: 12),
          ],
          TextFormField(
            key: const Key('email'),
            controller: _email,
            autofillHints: const [AutofillHints.email],
            keyboardType: TextInputType.emailAddress,
            textInputAction: TextInputAction.next,
            autocorrect: false,
            decoration: const InputDecoration(
              labelText: 'Электронная почта',
              prefixIcon: Icon(Icons.alternate_email),
            ),
            validator: (value) => value == null || !value.trim().contains('@')
                ? 'Введите почту'
                : null,
          ),
          const SizedBox(height: 12),
          TextFormField(
            key: const Key('password'),
            controller: _password,
            obscureText: !_showPassword,
            autofillHints: [
              _register ? AutofillHints.newPassword : AutofillHints.password,
            ],
            decoration: InputDecoration(
              labelText: 'Пароль',
              helperText: _register ? 'От 12 символов' : null,
              prefixIcon: const Icon(Icons.lock_outline),
              suffixIcon: IconButton(
                tooltip: _showPassword ? 'Скрыть пароль' : 'Показать пароль',
                onPressed: () => setState(() => _showPassword = !_showPassword),
                icon: Icon(
                  _showPassword
                      ? Icons.visibility_off_outlined
                      : Icons.visibility_outlined,
                ),
              ),
            ),
            onFieldSubmitted: (_) => _submit(),
            validator: (value) => value == null || value.isEmpty
                ? 'Введите пароль'
                : _register && value.runes.length < 12
                ? 'Введите от 12 символов'
                : null,
          ),
          if (_error ?? widget.notice case final error?) ...[
            const SizedBox(height: 14),
            Text(error, style: const TextStyle(color: red)),
          ],
          const SizedBox(height: 20),
          FilledButton(
            key: const Key('submit-auth'),
            onPressed: _loading ? null : _submit,
            child: Text(
              _loading
                  ? 'Подождите…'
                  : _register
                  ? 'Создать аккаунт'
                  : 'Войти',
            ),
          ),
          const SizedBox(height: 11),
          TextButton(
            onPressed: _loading ? null : _switchMode,
            child: Text(
              _register ? 'Уже есть аккаунт? Войти' : 'Зарегистрироваться',
            ),
          ),
        ],
      ),
    ),
  );

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _password.dispose();
    super.dispose();
  }
}
