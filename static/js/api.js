async function call(method, path, body) {
  const options = { method, headers: {} };
  if (body instanceof FormData) {
    options.body = body;
  } else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error('Cannot reach Dharana. Close the app and open it again.');
  }
  if (response.ok) return response.json();

  let message = 'Something went wrong';
  try {
    const detail = (await response.json()).detail;
    if (typeof detail === 'string') message = detail;
  } catch {
    message = 'Something went wrong';
  }
  const error = new Error(message);
  error.status = response.status;
  throw error;
}

export const api = {
  roots: () => call('GET', '/api/notebooks'),
  createRoot: (id, name) => call('POST', '/api/notebooks', { id, name }),
  renameRoot: (id, name) => call('PATCH', `/api/notebooks/${id}`, { name }),
  deleteRoot: (id) => call('DELETE', `/api/notebooks/${id}`),
  canvas: (rootId, parentId) => call('GET', `/api/notebooks/${rootId}/canvas${parentId ? `?parent=${parentId}` : ''}`),
  createItem: (item) => call('POST', '/api/items', item),
  updateItem: (id, changes) => call('PATCH', `/api/items/${id}`, changes),
  fetchImage: (url) => call('POST', '/api/fetch-image', { url }),
  preview: (url) => call('GET', `/api/preview?url=${encodeURIComponent(url)}`),
  openFile: (itemId, program) => call('POST', '/api/open', { item: itemId, program }),
  openUrl: (url) => call('POST', '/api/open', { url }),
  newFile: (kind, name) => call('POST', '/api/new-file', { kind, name }),
  readText: (itemId) => call('GET', `/api/text/${itemId}`),
  writeText: (itemId, text) => call('PUT', `/api/text/${itemId}`, { text }),
  recognize: (strokes) => call('POST', '/api/recognize', { strokes }),
  readSheet: (itemId, sheet) => call('GET', `/api/sheet/${itemId}${sheet ? `?sheet=${encodeURIComponent(sheet)}` : ''}`),
  writeSheet: (itemId, sheet, cells) => call('PUT', `/api/sheet/${itemId}`, { sheet, cells }),
  savePaint: (itemId, picture) => {
    const form = new FormData();
    form.append('file', picture, 'drawing.png');
    return call('PUT', `/api/paint/${itemId}`, form);
  },
  paintLayers: (itemId) => call('GET', `/api/paint/${itemId}/layers`),
  savePaintLayers: (itemId, picture, info, layers) => {
    const form = new FormData();
    form.append('file', picture, 'drawing.png');
    form.append('info', JSON.stringify(info));
    layers.forEach((layer, index) => form.append('layers', layer, `${index}.png`));
    return call('PUT', `/api/paint/${itemId}/layers`, form);
  },
  exportFile: (file, name) => {
    const form = new FormData();
    form.append('file', file, 'export');
    form.append('name', name);
    return call('POST', '/api/export', form);
  },
  discard: (file) => call('POST', '/api/discard', { file }),
  colors: () => call('GET', '/api/colors'),
  saveColor: (hex) => call('POST', '/api/colors', { id: crypto.randomUUID(), hex }),
  deleteColor: (id) => call('DELETE', `/api/colors/${id}`),
  savePalette: (id, name, colors) => call('PUT', `/api/palettes/${id}`, { name, colors }),
  deletePalette: (id) => call('DELETE', `/api/palettes/${id}`),
  makePdf: (picture, name, scale) => {
    const form = new FormData();
    form.append('file', picture, 'page.jpg');
    form.append('name', name);
    form.append('scale', String(scale));
    return call('POST', '/api/pdf', form);
  },
  upload: (file) => {
    const form = new FormData();
    form.append('file', file, file.name || 'image.png');
    return call('POST', '/api/files', form);
  },
};

export function fileUrl(data) {
  return `/files/${data.file}`;
}
