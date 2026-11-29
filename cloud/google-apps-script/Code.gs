const APP_MARKER = "discover-amzn-live-sync-v1";
const ROOT_FOLDER_NAME = "Discover amzn 实时同步";
const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_POST_CHARS = 15 * 1024 * 1024;
const MAX_PATH_BYTES = 480;
const MAX_MANIFEST_FILES = 8000;
const MAX_STORES = 500;
const TOKEN_PROPERTY = "DISCOVER_SYNC_TOKEN";
const ROOT_PROPERTY = "DISCOVER_ROOT_FOLDER_ID";

function doGet() {
  return output({ status: 200, service: "discover-amzn-google-drive-sync", storage: "google-drive" });
}

function doPost(event) {
  try {
    const raw = event && event.postData ? String(event.postData.contents || "") : "";
    if (raw.length > MAX_POST_CHARS) {
      return output({ status: 413, error: "Request is too large." });
    }
    const request = JSON.parse(raw || "{}");
    if (!authorized(request.token)) {
      return output({ status: 401, error: "Unauthorized." });
    }
    return output(route(request));
  } catch (error) {
    const message = String(error && error.message || "");
    if (/storage|quota|limit exceeded|insufficient storage|user rate limit|too many times/i.test(message)) {
      return output({ status: 507, error: "Google Drive quota is full or temporarily limited; local data was kept." });
    }
    return output({ status: 503, error: "Google Drive storage is temporarily unavailable." });
  }
}

function initializeDriveStorage() {
  const token = PropertiesService.getScriptProperties().getProperty(TOKEN_PROPERTY) || "";
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    throw new Error("Set the 64-character DISCOVER_SYNC_TOKEN in Apps Script Project Settings first.");
  }
  const root = rootFolder(true);
  return { ok: true, folderId: root.id, message: "Drive storage folder is ready." };
}

function output(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function authorized(supplied) {
  const expected = PropertiesService.getScriptProperties().getProperty(TOKEN_PROPERTY) || "";
  const candidate = String(supplied || "");
  if (!/^[a-f0-9]{64}$/i.test(expected) || candidate.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ candidate.charCodeAt(index);
  }
  return difference === 0;
}

function route(request) {
  const method = String(request.method || "").toUpperCase();
  if (method !== "GET" && method !== "PUT") return { status: 405, error: "Method not allowed." };
  const parts = decodePath(request.path);
  if (!parts || parts[0] !== "api" || parts[1] !== "v1" || parts[2] !== "stores") {
    return { status: 404, error: "Not found." };
  }

  if (parts.length === 3 && method === "GET") {
    return { status: 200, stores: listStores() };
  }
  if (parts.length === 5 && parts[4] === "manifest" && method === "GET") {
    const store = safeSegment(parts[3]);
    if (!store) return { status: 400, error: "Invalid store." };
    return { status: 200, modules: storeManifest(store) };
  }
  if (parts.length < 7 || parts[4] !== "modules" || parts[6] !== "files") {
    return { status: 404, error: "Not found." };
  }

  const store = safeSegment(parts[3]);
  const moduleName = safeSegment(parts[5]);
  if (!store || !moduleName) return { status: 400, error: "Invalid store or module." };
  const relative = parts.length > 7 ? parts.slice(7).join("/") : "";

  if (!relative && method === "GET") {
    return { status: 200, files: listModuleFiles(store, moduleName) };
  }
  if (!relative) return { status: 400, error: "File path is required." };
  if (method === "GET") return readFile(store, moduleName, relative);
  return writeFile(request, store, moduleName, relative);
}

function decodePath(value) {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  try {
    const parts = value.split("/").filter(Boolean).map(function (part) {
      return decodeURIComponent(part);
    });
    if (parts.some(function (part) {
      return !part || part === "." || part === ".." || part.indexOf("\\") >= 0 ||
        /[\x00-\x1f]/.test(part);
    })) return null;
    return parts;
  } catch (error) {
    return null;
  }
}

function safeSegment(value) {
  return /^[A-Za-z0-9_-]{1,80}$/.test(String(value || "")) ? String(value) : "";
}

function validateRelativePath(value, store, moduleName) {
  const path = String(value || "");
  if (!path || path.length > 300 || path.split("/").some(function (part) {
    return !part || part === "." || part === ".." || part.indexOf("\\") >= 0 ||
      /[\x00-\x1f]/.test(part);
  })) return false;
  return Utilities.newBlob(store + "/" + moduleName + "/" + path).getBytes().length <= MAX_PATH_BYTES;
}

function pathKey(path) {
  return hexDigest(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, path, Utilities.Charset.UTF_8));
}

function fileNameForPath(path) {
  const basename = path.split("/").pop();
  const readable = basename.replace(/[^\w\u4e00-\u9fa5.-]/g, "_").slice(0, 160) || "data";
  return readable + "--" + pathKey(path).slice(0, 12);
}

function hexDigest(bytes) {
  return bytes.map(function (value) {
    return ("0" + (value & 255).toString(16)).slice(-2);
  }).join("");
}

function rootFolder(create) {
  const properties = PropertiesService.getScriptProperties();
  const rootId = properties.getProperty(ROOT_PROPERTY);
  if (rootId) return Drive.Files.get(rootId, { fields: "id,name,mimeType,description" });
  if (!create) return null;
  const folder = Drive.Files.create({
    name: ROOT_FOLDER_NAME,
    mimeType: FOLDER_MIME_TYPE,
    description: APP_MARKER + ":root"
  });
  properties.setProperty(ROOT_PROPERTY, folder.id);
  return folder;
}

function listChildren(parentId, foldersOnly) {
  const typeFilter = foldersOnly ? " and mimeType = '" + FOLDER_MIME_TYPE + "'" :
    " and mimeType != '" + FOLDER_MIME_TYPE + "'";
  const query = "'" + parentId + "' in parents and trashed = false" + typeFilter;
  const result = [];
  let pageToken = null;
  do {
    const options = {
      q: query,
      pageSize: 1000,
      fields: "nextPageToken,files(id,name,mimeType,description,size,modifiedTime)"
    };
    if (pageToken) options.pageToken = pageToken;
    const response = Drive.Files.list(options);
    result.push.apply(result, response.files || []);
    pageToken = response.nextPageToken || null;
  } while (pageToken);
  return result;
}

function childFolder(parentId, name, marker, create) {
  const folders = listChildren(parentId, true);
  for (let index = 0; index < folders.length; index += 1) {
    const folder = folders[index];
    if (folder.name === name && folder.description === marker) return folder;
  }
  if (!create) return null;
  return Drive.Files.create({
    name: name,
    mimeType: FOLDER_MIME_TYPE,
    parents: [parentId],
    description: marker
  });
}

function storeFolder(store, create) {
  const root = rootFolder(create);
  return root ? childFolder(root.id, store, APP_MARKER + ":store", create) : null;
}

function moduleFolder(store, moduleName, create) {
  const parent = storeFolder(store, create);
  return parent ? childFolder(parent.id, moduleName, APP_MARKER + ":module", create) : null;
}

function listStores() {
  const root = rootFolder(false);
  if (!root) return [];
  const result = [];
  const folders = listChildren(root.id, true);
  for (let index = 0; index < folders.length; index += 1) {
    const folder = folders[index];
    if (folder.description !== APP_MARKER + ":store" || !safeSegment(folder.name)) continue;
    result.push(folder.name);
    if (result.length > MAX_STORES) throw new Error("Store count limit exceeded.");
  }
  return result.sort();
}

function fileMetadata(file) {
  try {
    const metadata = JSON.parse(file.description || "{}");
    if (metadata.app !== APP_MARKER || typeof metadata.path !== "string" ||
        !/^sha256:[a-f0-9]{64}$/i.test(metadata.version || "")) return null;
    return metadata;
  } catch (error) {
    return null;
  }
}

function listModuleFiles(store, moduleName) {
  const folder = moduleFolder(store, moduleName, false);
  if (!folder) return [];
  const result = [];
  const files = listChildren(folder.id, false);
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const metadata = fileMetadata(file);
    if (!metadata || !validateRelativePath(metadata.path, store, moduleName)) continue;
    result.push({
      path: metadata.path,
      version: metadata.version,
      size: Number(file.size || metadata.size || 0),
      modifiedAt: file.modifiedTime || metadata.modifiedAt
    });
    if (result.length > MAX_MANIFEST_FILES) throw new Error("Manifest file limit exceeded.");
  }
  result.sort(function (left, right) {
    return left.path.localeCompare(right.path);
  });
  return result;
}

function storeManifest(store) {
  const folder = storeFolder(store, false);
  if (!folder) return {};
  const modules = {};
  const children = listChildren(folder.id, true);
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    if (child.description !== APP_MARKER + ":module" || !safeSegment(child.name)) continue;
    modules[child.name] = listModuleFiles(store, child.name);
  }
  return modules;
}

function findDataFile(folder, relative) {
  if (!folder) return null;
  const query = "'" + folder.id + "' in parents and name = '" + fileNameForPath(relative) + "' and trashed = false";
  const result = Drive.Files.list({
    q: query,
    pageSize: 20,
    fields: "files(id,name,mimeType,description,size,modifiedTime)"
  });
  const files = result.files || [];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const metadata = fileMetadata(file);
    if (metadata && metadata.path === relative) return file;
  }
  return null;
}

function readFile(store, moduleName, relative) {
  if (!validateRelativePath(relative, store, moduleName)) return { status: 400, error: "Invalid file path." };
  const file = findDataFile(moduleFolder(store, moduleName, false), relative);
  if (!file) return { status: 404, error: "File not found." };
  const metadata = fileMetadata(file);
  const url = "https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(file.id) + "?alt=media";
  const downloaded = UrlFetchApp.fetch(url, {
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  if (downloaded.getResponseCode() >= 400) throw new Error("Drive file download failed.");
  return {
    status: 200,
    version: metadata.version,
    size: Number(file.size || metadata.size || 0),
    bodyBase64: Utilities.base64Encode(downloaded.getBlob().getBytes())
  };
}

function writeFile(request, store, moduleName, relative) {
  if (!validateRelativePath(relative, store, moduleName)) return { status: 400, error: "Invalid file path." };
  const expected = String(request.expectedVersion || "");
  const claimed = String(request.contentSha256 || "");
  const encoded = String(request.bodyBase64 || "");
  if (!expected || !/^sha256:[a-f0-9]{64}$/i.test(claimed)) {
    return { status: 400, error: "A valid expected version and SHA-256 are required." };
  }
  if (encoded.length > Math.ceil(MAX_FILE_BYTES * 4 / 3) + 8) {
    return { status: 413, error: "File size limit reached (10 MiB)." };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const bytes = Utilities.base64Decode(encoded);
    if (bytes.length > MAX_FILE_BYTES) return { status: 413, error: "File size limit reached (10 MiB)." };
    const calculated = "sha256:" + hexDigest(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
    if (calculated.toLowerCase() !== claimed.toLowerCase()) {
      return { status: 422, error: "Payload checksum does not match." };
    }

    const folder = moduleFolder(store, moduleName, true);
    const existing = findDataFile(folder, relative);
    const existingMetadata = existing ? fileMetadata(existing) : null;
    const currentVersion = existingMetadata ? existingMetadata.version : "0";
    if (currentVersion === claimed) {
      return { status: 200, path: relative, version: claimed, size: existing ? Number(existing.size || 0) : bytes.length };
    }
    if (currentVersion !== expected) {
      return { status: 409, error: "Version conflict.", currentVersion: currentVersion };
    }

    const metadata = {
      app: APP_MARKER,
      path: relative,
      version: claimed,
      size: bytes.length,
      modifiedAt: new Date().toISOString()
    };
    const description = JSON.stringify(metadata);
    const fileName = fileNameForPath(relative);
    const blob = Utilities.newBlob(bytes, "application/octet-stream", fileName);
    if (existing) {
      Drive.Files.update(
        { description: description },
        existing.id,
        blob,
        { fields: "id,size,description" }
      );
    } else {
      Drive.Files.create(
        {
          name: fileName,
          mimeType: "application/octet-stream",
          parents: [folder.id],
          description: description
        },
        blob,
        { fields: "id,size,description" }
      );
    }
    return { status: 200, path: relative, version: claimed, size: bytes.length };
  } finally {
    lock.releaseLock();
  }
}

