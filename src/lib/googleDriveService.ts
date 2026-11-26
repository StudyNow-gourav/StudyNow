import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { auth, driveAuth, googleDriveProvider } from './firebase';

export interface DriveAccountInfo {
  email: string;
  displayName: string;
  quotaLimitBytes: number;
  quotaUsageBytes: number;
  folderId: string;
  folderUrl: string;
}

export interface DriveUploadedFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  webViewLink: string;
  folderId: string;
}

export interface PickedDriveFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

// Strictly in-memory OAuth access token cache (never persisted to localStorage/sessionStorage)
let cachedDriveToken: string | null = null;
let cachedAccountInfo: DriveAccountInfo | null = null;
let driveListenersBound = false;
const subscribers = new Set<() => void>();

function notifyDriveStateChange() {
  for (const listener of subscribers) {
    listener();
  }
}

export function subscribeDriveConnection(listener: () => void): () => void {
  if (!driveListenersBound) {
    driveListenersBound = true;
    onAuthStateChanged(auth, (primaryUser) => {
      if (!primaryUser) {
        cachedDriveToken = null;
        cachedAccountInfo = null;
        void signOut(driveAuth).catch(() => undefined);
        notifyDriveStateChange();
      }
    });
  }
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function getDriveAccessToken(): string | null {
  return cachedDriveToken;
}

export function getConnectedDriveAccount(): DriveAccountInfo | null {
  return cachedAccountInfo;
}

export async function disconnectGoogleDriveAccount(): Promise<void> {
  cachedDriveToken = null;
  cachedAccountInfo = null;
  try {
    await signOut(driveAuth);
  } catch {
    // Ignore sign-out errors
  }
  notifyDriveStateChange();
}

async function parseGoogleApiError(resp: Response): Promise<{
  status: number;
  message: string;
  reason: string;
}> {
  const raw = await resp.text().catch(() => '');
  try {
    const parsed = JSON.parse(raw) as {
      error?: {
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string; message?: string }>;
        details?: Array<{ reason?: string }>;
      };
    };
    const errObj = parsed.error;
    const reason =
      errObj?.details?.[0]?.reason ||
      errObj?.errors?.[0]?.reason ||
      errObj?.status ||
      '';
    const message =
      errObj?.message ||
      errObj?.errors?.[0]?.message ||
      raw ||
      `HTTP ${resp.status}`;
    return { status: resp.status, message, reason };
  } catch {
    return { status: resp.status, message: raw || `HTTP ${resp.status}`, reason: '' };
  }
}

function formatDriveApiFailure(parsed: {
  status: number;
  message: string;
  reason: string;
}): Error {
  const combined = `${parsed.reason} ${parsed.message}`.toLowerCase();
  if (
    parsed.status === 403 &&
    (combined.includes('accessnotconfigured') ||
      combined.includes('has not been used in project') ||
      combined.includes('it is disabled'))
  ) {
    const urlMatch = parsed.message.match(/https:\/\/console\.[^\s)]+/);
    const enableUrl =
      urlMatch?.[0] ||
      'https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=744715142583';
    return new Error(
      `Google Drive API is disabled in your Google Cloud project. Enable it at ${enableUrl}, wait a minute, and try connecting Drive again.`
    );
  }
  if (
    parsed.status === 403 &&
    (combined.includes('insufficient') ||
      combined.includes('scope') ||
      combined.includes('permission'))
  ) {
    return new Error(
      'Google Drive permissions were not checked during sign-in. Click Connect/Switch Drive again and check the Google Drive permission boxes before clicking Continue.'
    );
  }
  if (parsed.status === 401) {
    return new Error('Google Drive session expired. Please reconnect Drive.');
  }
  return new Error(`Could not read Google Drive account details (${parsed.status}: ${parsed.message}).`);
}

async function fetchDriveAbout(accessToken: string): Promise<{
  email: string;
  displayName: string;
  quotaLimitBytes: number;
  quotaUsageBytes: number;
}> {
  const resp = await fetch(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName),storageQuota(limit,usage,usageInDrive)',
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!resp.ok) {
    const parsed = await parseGoogleApiError(resp);
    throw formatDriveApiFailure(parsed);
  }
  const data = (await resp.json()) as {
    user?: { emailAddress?: string; displayName?: string };
    storageQuota?: { limit?: string; usage?: string; usageInDrive?: string };
  };
  return {
    email: data.user?.emailAddress || driveAuth.currentUser?.email || 'Connected Gmail',
    displayName: data.user?.displayName || driveAuth.currentUser?.displayName || 'Google Drive',
    quotaLimitBytes: Number(data.storageQuota?.limit || 15 * 1024 * 1024 * 1024),
    quotaUsageBytes: Number(data.storageQuota?.usage || data.storageQuota?.usageInDrive || 0),
  };
}

export async function ensureStudyNowDriveFolder(accessToken: string): Promise<{
  id: string;
  url: string;
}> {
  const q = encodeURIComponent(
    "name = 'StudyNow Library' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
  );
  const searchResp = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,webViewLink)&pageSize=5`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (searchResp.ok) {
    const searchData = (await searchResp.json()) as {
      files?: Array<{ id?: string; webViewLink?: string }>;
    };
    const existing = searchData.files?.[0];
    if (existing?.id) {
      return {
        id: existing.id,
        url: existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
      };
    }
  } else if (searchResp.status === 401 || searchResp.status === 403) {
    const parsed = await parseGoogleApiError(searchResp);
    throw formatDriveApiFailure(parsed);
  }

  const createResp = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'StudyNow Library',
        mimeType: 'application/vnd.google-apps.folder',
        appProperties: { studynowRoot: 'true' },
      }),
    }
  );
  if (!createResp.ok) {
    const parsed = await parseGoogleApiError(createResp);
    throw formatDriveApiFailure(parsed);
  }
  const created = (await createResp.json()) as { id: string; webViewLink?: string };
  return {
    id: created.id,
    url: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

export async function connectGoogleDriveAccount(): Promise<DriveAccountInfo> {
  const result = await signInWithPopup(driveAuth, googleDriveProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Google Drive access permission was not granted.');
  }

  const token = credential.accessToken;
  const folder = await ensureStudyNowDriveFolder(token);
  let about: {
    email: string;
    displayName: string;
    quotaLimitBytes: number;
    quotaUsageBytes: number;
  };
  try {
    about = await fetchDriveAbout(token);
  } catch {
    about = {
      email: result.user.email || driveAuth.currentUser?.email || 'Connected Gmail',
      displayName: result.user.displayName || driveAuth.currentUser?.displayName || 'Google Drive',
      quotaLimitBytes: 15 * 1024 * 1024 * 1024,
      quotaUsageBytes: 0,
    };
  }

  cachedDriveToken = token;
  cachedAccountInfo = {
    email: about.email,
    displayName: about.displayName,
    quotaLimitBytes: about.quotaLimitBytes,
    quotaUsageBytes: about.quotaUsageBytes,
    folderId: folder.id,
    folderUrl: folder.url,
  };
  notifyDriveStateChange();
  return cachedAccountInfo;
}

export async function refreshDriveAccountQuota(): Promise<DriveAccountInfo | null> {
  if (!cachedDriveToken || !cachedAccountInfo) return null;
  try {
    const about = await fetchDriveAbout(cachedDriveToken);
    cachedAccountInfo = {
      ...cachedAccountInfo,
      email: about.email,
      displayName: about.displayName,
      quotaLimitBytes: about.quotaLimitBytes,
      quotaUsageBytes: about.quotaUsageBytes,
    };
    notifyDriveStateChange();
    return cachedAccountInfo;
  } catch (err) {
    if (err instanceof Error && err.message.includes('401')) {
      cachedDriveToken = null;
      cachedAccountInfo = null;
      notifyDriveStateChange();
    }
    return null;
  }
}

export async function setDriveFileAnyoneReadable(
  driveFileId: string,
  accessToken: string
): Promise<void> {
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}/permissions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    }
  );
  if (!resp.ok) {
    const msg = await resp.text().catch(() => '');
    throw new Error(`Could not share Drive file as view-only. ${msg}`.trim());
  }
}

export async function uploadBlobToGoogleDrive(params: {
  blob: Blob;
  fileName: string;
  mimeType: string;
  folderId?: string;
  accessToken: string;
  makeShareableLink?: boolean;
}): Promise<DriveUploadedFile> {
  const { blob, fileName, mimeType, accessToken, makeShareableLink } = params;
  const folderId = params.folderId || (await ensureStudyNowDriveFolder(accessToken)).id;

  const metadata = {
    name: fileName,
    mimeType,
    parents: [folderId],
    appProperties: { studynowSynced: 'true' },
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', blob, fileName);

  const uploadResp = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: form,
    }
  );

  if (uploadResp.status === 401) {
    cachedDriveToken = null;
    notifyDriveStateChange();
    throw new Error('Google Drive session expired. Please reconnect your Google Drive account.');
  }

  if (!uploadResp.ok) {
    const errText = await uploadResp.text().catch(() => '');
    throw new Error(`Google Drive upload failed (${uploadResp.status}). ${errText}`.trim());
  }

  const created = (await uploadResp.json()) as {
    id: string;
    name?: string;
    mimeType?: string;
    size?: string;
    webViewLink?: string;
  };

  if (makeShareableLink) {
    await setDriveFileAnyoneReadable(created.id, accessToken).catch(() => undefined);
  }

  return {
    id: created.id,
    name: created.name || fileName,
    mimeType: created.mimeType || mimeType,
    sizeBytes: Number(created.size || blob.size),
    webViewLink:
      created.webViewLink || `https://drive.google.com/file/d/${created.id}/view`,
    folderId,
  };
}

export async function downloadDriveFileBytes(
  driveFileId: string,
  accessToken: string
): Promise<Uint8Array> {
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (resp.status === 401) {
    cachedDriveToken = null;
    notifyDriveStateChange();
    throw new Error('Google Drive session expired. Please reconnect Google Drive.');
  }
  if (!resp.ok) {
    throw new Error(`Could not download file from Google Drive (HTTP ${resp.status}).`);
  }
  const buf = await resp.arrayBuffer();
  return new Uint8Array(buf);
}

export async function deleteDriveFile(
  driveFileId: string,
  accessToken: string
): Promise<void> {
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!resp.ok && resp.status !== 404) {
    throw new Error(`Could not delete Google Drive file (HTTP ${resp.status}).`);
  }
}

let pickerApiPromise: Promise<void> | null = null;

function loadGooglePickerApi(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Picker requires a browser environment.'));
  }
  const win = window as unknown as {
    gapi?: { load: (name: string, cb: () => void) => void };
    google?: { picker?: unknown };
  };
  if (win.google?.picker) {
    return Promise.resolve();
  }
  if (pickerApiPromise) return pickerApiPromise;

  pickerApiPromise = new Promise<void>((resolve, reject) => {
    const finishLoad = () => {
      const gapi = (window as unknown as {
        gapi?: { load: (name: string, cb: { callback: () => void; onerror?: () => void }) => void };
      }).gapi;
      if (!gapi) {
        reject(new Error('Google API loader failed.'));
        return;
      }
      gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => reject(new Error('Failed to load Google Picker.')),
      });
    };

    const existing = document.querySelector('script[data-studynow-gapi="true"]');
    if (existing) {
      if ((window as unknown as { gapi?: unknown }).gapi) {
        finishLoad();
      } else {
        existing.addEventListener('load', finishLoad, { once: true });
      }
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.dataset.studynowGapi = 'true';
    script.onload = finishLoad;
    script.onerror = () => reject(new Error('Could not load Google Picker script.'));
    document.head.appendChild(script);
  });

  return pickerApiPromise;
}

export async function openGoogleDrivePdfPicker(
  accessToken: string
): Promise<PickedDriveFile | null> {
  await loadGooglePickerApi();

  const googleGlobal = (
    window as unknown as {
      google: {
        picker: {
          PickerBuilder: new () => {
            addView: (view: unknown) => unknown;
            setOAuthToken: (token: string) => unknown;
            setCallback: (cb: (data: {
              action: string;
              docs?: Array<{ id?: string; name?: string; mimeType?: string; sizeBytes?: number }>;
            }) => void) => unknown;
            setOrigin: (origin: string) => unknown;
            setTitle: (title: string) => unknown;
            build: () => { setVisible: (visible: boolean) => void };
          };
          DocsView: new (viewId: string) => {
            setMimeTypes: (mimes: string) => unknown;
            setIncludeFolders: (include: boolean) => unknown;
          };
          ViewId: { DOCS: string };
          Action: { PICKED: string; CANCEL: string };
        };
      };
    }
  ).google;

  const pickerOrigin =
    window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0
      ? window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1]
      : window.location.origin;

  return new Promise<PickedDriveFile | null>((resolve) => {
    const view = new googleGlobal.picker.DocsView(googleGlobal.picker.ViewId.DOCS);
    view.setMimeTypes('application/pdf');
    view.setIncludeFolders(true);

    const builder = new googleGlobal.picker.PickerBuilder();
    builder.addView(view);
    builder.setOAuthToken(accessToken);
    builder.setOrigin(pickerOrigin);
    builder.setTitle('Select a PDF from Google Drive');
    builder.setCallback((data) => {
      if (data.action === googleGlobal.picker.Action.PICKED && data.docs?.[0]?.id) {
        const picked = data.docs[0];
        resolve({
          id: picked.id!,
          name: picked.name || 'study-note.pdf',
          mimeType: picked.mimeType || 'application/pdf',
          sizeBytes: typeof picked.sizeBytes === 'number' ? picked.sizeBytes : 0,
        });
      } else if (data.action === googleGlobal.picker.Action.CANCEL) {
        resolve(null);
      }
    });
    const picker = builder.build();
    picker.setVisible(true);
  });
}
