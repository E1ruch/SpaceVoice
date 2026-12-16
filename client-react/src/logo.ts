const invalid =
  'Выберите PNG или JPEG до 5 МБ, 24 Мп и с соотношением сторон до 32:1.'

export function checkSize(width: number, height: number) {
  if (
    !width ||
    !height ||
    width * height > 24000000 ||
    Math.max(width, height) > 32 * Math.min(width, height)
  )
    throw Error(invalid)
}

// Read the size before asking the browser to allocate the decoded image.
function inspect(view: DataView) {
  if (view.byteLength < 24) throw Error(invalid)
  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    checkSize(view.getUint32(16), view.getUint32(20))
    return 'image/png'
  }
  if (view.getUint16(0) === 0xffd8) {
    let i = 2
    while (i + 9 < view.byteLength && view.getUint8(i++) === 255) {
      const marker = view.getUint8(i++)
      if (marker === 255) {
        i--
        continue
      }
      const length = view.getUint16(i)
      if (length < 2 || i + length > view.byteLength) break
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
        checkSize(view.getUint16(i + 5), view.getUint16(i + 3))
        return 'image/jpeg'
      }
      i += length
    }
  }
  throw Error(invalid)
}
export async function thumbnail(file: File) {
  if (file.size > 5 * 1024 * 1024) throw Error(invalid)
  const buffer = await file.arrayBuffer()
  const type = inspect(new DataView(buffer))
  const image = await createImageBitmap(new Blob([buffer], { type })).catch(
    () => {
      throw Error(invalid)
    },
  )
  try {
    const { width, height } = image
    checkSize(width, height)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 96
    const context = canvas.getContext('2d')
    if (!context) throw Error('Не удалось подготовить изображение.')
    const side = Math.min(width, height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(
      image,
      (width - side) / 2,
      (height - side) / 2,
      side,
      side,
      0,
      0,
      96,
      96,
    )
    return canvas.toDataURL('image/png').split(',')[1]
  } finally {
    image.close()
  }
}
