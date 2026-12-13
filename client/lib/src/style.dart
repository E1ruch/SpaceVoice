import 'package:material_ui/material_ui.dart';

const ink = Color(0xff172332);
const muted = Color(0xff596676);
const line = Color(0xffe5e9e9);
const canvas = Color(0xfff9fbfa);
const rail = Color(0xfff1f5f4);
const green = Color(0xff007e5a);
const mint = Color(0xffddf4ec);
const darkGreen = Color(0xff123c32);
const red = Color(0xffb33e42);

const forestImage = 'assets/forest-banner.jpg';

// Keep keyboard focus visible without painting a background on pointer actions.
final actionOverlay = WidgetStateProperty.resolveWith<Color?>((states) {
  if (states.contains(WidgetState.hovered) ||
      states.contains(WidgetState.pressed)) {
    return Colors.transparent;
  }
  return null;
});

ThemeData spaceVoiceTheme() {
  final actionStyle = ButtonStyle(overlayColor: actionOverlay);
  const scheme = ColorScheme.light(
    primary: green,
    onPrimary: Colors.white,
    secondary: darkGreen,
    onSecondary: Colors.white,
    surface: Colors.white,
    onSurface: ink,
    outline: line,
    error: red,
  );
  return ThemeData(
    colorScheme: scheme,
    scaffoldBackgroundColor: canvas,
    hoverColor: Colors.transparent,
    highlightColor: Colors.transparent,
    splashFactory: NoSplash.splashFactory,
    iconButtonTheme: IconButtonThemeData(style: actionStyle),
    textButtonTheme: TextButtonThemeData(style: actionStyle),
    outlinedButtonTheme: OutlinedButtonThemeData(style: actionStyle),
    dividerColor: line,
    dividerTheme: const DividerThemeData(color: line, thickness: 1),
    visualDensity: VisualDensity.standard,
    useMaterial3: true,
    inputDecorationTheme: const InputDecorationTheme(
      filled: true,
      fillColor: canvas,
      contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 15),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.all(Radius.circular(12)),
        borderSide: BorderSide(color: line),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.all(Radius.circular(12)),
        borderSide: BorderSide(color: line),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: actionStyle.merge(
        FilledButton.styleFrom(
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(10),
          ),
          minimumSize: const Size(0, 44),
          padding: const EdgeInsets.symmetric(horizontal: 20),
        ),
      ),
    ),
  );
}

class Wordmark extends StatelessWidget {
  const Wordmark({super.key, this.light = false});

  final bool light;

  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      Container(
        width: 31,
        height: 31,
        decoration: BoxDecoration(
          color: light ? Colors.white : green,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Icon(
          Icons.satellite_alt_rounded,
          size: 18,
          color: light ? green : Colors.white,
        ),
      ),
      const SizedBox(width: 10),
      Text(
        'SpaceVoice',
        style: TextStyle(
          color: light ? Colors.white : ink,
          fontSize: 20,
          fontWeight: FontWeight.w800,
          letterSpacing: -0.75,
        ),
      ),
    ],
  );
}

class Avatar extends StatelessWidget {
  const Avatar(this.name, {super.key, this.size = 38});

  final String name;
  final double size;

  @override
  Widget build(BuildContext context) {
    const backgrounds = [
      Color(0xffe1f4ec),
      Color(0xffeee7fb),
      Color(0xffffebd4),
      Color(0xffe2edf9),
    ];
    const foregrounds = [
      Color(0xff13624d),
      Color(0xff584181),
      Color(0xff844b24),
      Color(0xff315384),
    ];
    final display = name.trim();
    final index =
        display.runes.fold<int>(0, (a, b) => a + b) % backgrounds.length;
    return SizedBox.square(
      dimension: size,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: backgrounds[index],
          borderRadius: BorderRadius.circular(size * .36),
        ),
        child: Center(
          child: Text(
            display.isEmpty ? '?' : display.characters.first.toUpperCase(),
            style: TextStyle(
              fontWeight: FontWeight.w800,
              color: foregrounds[index],
              fontSize: size * .39,
            ),
          ),
        ),
      ),
    );
  }
}
