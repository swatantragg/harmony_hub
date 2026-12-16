// What a file is, as far as Google Drive can say: its family from its MIME
// type, and the content type the sync gives a file nobody has typed yet.

const PREFERRED = {
  Audio: 'Master Audio',
  Video: 'Horizontal Video',
  Image: 'Banner Image',
  Document: 'Credits / Metadata Sheet',
};

export function familyFromMime(mimeType) {
  const mime = String(mimeType ?? '');
  if (mime.startsWith('audio/')) return 'Audio';
  if (mime.startsWith('video/')) return 'Video';
  if (mime.startsWith('image/')) return 'Image';
  return 'Document';
}

// Custom types are editable, so the landing type is resolved against the live
// vocabulary rather than hardcoded — a renamed type must not break the import.
export function typeForFamily(family, types) {
  const preferred = types.find((t) => t.type === PREFERRED[family]);
  return (preferred || types.find((t) => t.family === family) || types[0]).type;
}
