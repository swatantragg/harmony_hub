// Links that open a file, or the folder it sits in, at drive.google.com.
//
// Only ever an https Drive address: a link written into a spreadsheet or put
// behind a button is something somebody clicks without reading.

const DRIVE_ID = /^[A-Za-z0-9_-]{6,200}$/;

const https = (value) => {
  const text = String(value ?? '');
  return /^https:\/\//i.test(text) ? text : '';
};

/** Opens the file itself in Google Drive. */
export function fileLinkOf(asset) {
  const own = https(asset?.drive?.webViewLink);
  if (own) return own;
  const id = asset?.drive?.fileId;
  return id && DRIVE_ID.test(id) ? `https://drive.google.com/file/d/${id}/view` : '';
}

/** Opens a folder of the library in Google Drive. */
export function folderLinkOf(folder) {
  const own = https(folder?.driveWebViewLink);
  if (own) return own;
  const id = folder?.driveFolderId;
  return id && DRIVE_ID.test(id) ? `https://drive.google.com/drive/folders/${id}` : '';
}

/**
 * Opens the Drive folder the file is in right now — where it actually is, not
 * where the library filed it, should the two ever disagree for a moment while
 * a move is being followed. Drive's own parent id first; then the library
 * folder; then the top of the library.
 */
export function fileFolderLinkOf(asset, folder = null, libraryUrl = null) {
  const parent = asset?.drive?.parentId;
  if (parent && DRIVE_ID.test(parent)) {
    if (folder && folder.driveFolderId === parent) return folderLinkOf(folder) || `https://drive.google.com/drive/folders/${parent}`;
    return `https://drive.google.com/drive/folders/${parent}`;
  }
  return folderLinkOf(folder) || https(libraryUrl) || '';
}
