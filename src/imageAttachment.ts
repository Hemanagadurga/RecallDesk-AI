export const imageMediaTypes = ['image/jpeg', 'image/png', 'image/webp'] as const

export type ImageMediaType = typeof imageMediaTypes[number]

export type ValidImageAttachment = { dataUrl: string; mediaType: ImageMediaType; previewUrl: string }

export type ImageValidationResult = { ok: true; image: ValidImageAttachment } | { ok: false; error: string }

const maxImageBytes = 3 * 1024 * 1024

const signatures: Record<ImageMediaType, (bytes: Uint8Array) => boolean> = {
  'image/jpeg': (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/png': (bytes) => bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a,
  'image/webp': (bytes) => String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP',
}

function readAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read the image.'))
    reader.onerror = () => reject(new Error('Could not read the image.'))
    reader.readAsDataURL(file)
  })
}

function decodeDataUrl(dataUrl: string) {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl)
  if (!match) return null
  const binary = atob(match[2])
  return { mediaType: match[1], bytes: Uint8Array.from(binary, (character) => character.charCodeAt(0)) }
}

export async function validateImageFile(file: File): Promise<ImageValidationResult> {
  if (!(imageMediaTypes as readonly string[]).includes(file.type)) {
    return { ok: false, error: 'Choose a JPEG, PNG, or WebP image.' }
  }
  if (!file.size) return { ok: false, error: 'That image is empty. Choose another file.' }
  if (file.size > maxImageBytes) return { ok: false, error: 'Image must be under 3 MB. Choose a smaller file.' }
  const dataUrl = await readAsDataUrl(file)
  const decoded = decodeDataUrl(dataUrl)
  const mediaType = file.type as ImageMediaType
  if (!decoded || decoded.mediaType !== mediaType || decoded.bytes.length !== file.size || !signatures[mediaType](decoded.bytes)) {
    return { ok: false, error: 'The file contents do not match a valid JPEG, PNG, or WebP image.' }
  }
  return { ok: true, image: { dataUrl, mediaType, previewUrl: URL.createObjectURL(file) } }
}

export function releaseImagePreview(image: ValidImageAttachment | null) {
  if (image) URL.revokeObjectURL(image.previewUrl)
}
