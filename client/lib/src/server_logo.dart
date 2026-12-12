import 'dart:math' show min;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:file_selector/file_selector.dart';

const _maxBytes = 5 * 1024 * 1024;

enum LogoError implements Exception {
  size('Размер файла превышает 5 МБ. Выберите файл поменьше.'),
  format('Для логотипа подходит только PNG или JPEG.'),
  resolution('Разрешение больше 24 Мп. Уменьшите изображение.'),
  proportions('Изображение слишком вытянуто. Обрежьте его ближе к квадрату.'),
  decode('Не удалось обработать изображение. Попробуйте другой файл.');

  const LogoError(this.message);
  final String message;
}

Future<Uint8List?> pickServerLogo() async {
  const images = XTypeGroup(
    label: 'PNG, JPEG',
    extensions: ['png', 'jpg', 'jpeg'],
    mimeTypes: ['image/png', 'image/jpeg'],
    uniformTypeIdentifiers: ['public.png', 'public.jpeg'],
  );
  final file = await openFile(acceptedTypeGroups: [images]);
  if (file == null) return null;
  if (await file.length() > _maxBytes) throw LogoError.size;
  return thumbnail(await file.readAsBytes());
}

Future<Uint8List> thumbnail(Uint8List bytes) async {
  if (bytes.length > _maxBytes) throw LogoError.size;
  if (bytes.length < 8 ||
      !((bytes[0] == 137 &&
              bytes[1] == 80 &&
              bytes[2] == 78 &&
              bytes[3] == 71) ||
          (bytes[0] == 255 && bytes[1] == 216))) {
    throw LogoError.format;
  }
  try {
    // Encoded ImageDescriptor.width/height throw on Flutter Web.
    final codec = await ui.instantiateImageCodecWithSize(
      await ui.ImmutableBuffer.fromUint8List(bytes),
      getTargetSize: (width, height) {
        if (width * height > 24000000) throw LogoError.resolution;
        if (width > height * 32 || height > width * 32) {
          throw LogoError.proportions;
        }
        return width >= height
            ? const ui.TargetImageSize(height: 96)
            : const ui.TargetImageSize(width: 96);
      },
    );
    try {
      final source = (await codec.getNextFrame()).image;
      try {
        return await _crop(source);
      } finally {
        source.dispose();
      }
    } finally {
      codec.dispose();
    }
  } on LogoError {
    rethrow;
  } catch (_) {
    throw LogoError.decode;
  }
}

Future<Uint8List> _crop(ui.Image source) async {
  // Decoders may leave small images at their original size.
  final side = min(source.width, source.height).toDouble();
  final recorder = ui.PictureRecorder();
  ui.Canvas(recorder).drawImageRect(
    source,
    ui.Rect.fromCenter(
      center: ui.Offset(source.width / 2, source.height / 2),
      width: side,
      height: side,
    ),
    const ui.Rect.fromLTWH(0, 0, 96, 96),
    ui.Paint()..filterQuality = ui.FilterQuality.medium,
  );
  final picture = recorder.endRecording();
  try {
    final image = await picture.toImage(96, 96);
    try {
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      if (data == null) throw LogoError.decode;
      return Uint8List.sublistView(data);
    } finally {
      image.dispose();
    }
  } finally {
    picture.dispose();
  }
}
