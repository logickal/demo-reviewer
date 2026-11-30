const audioTypes = new Map([
  ['wav', 'audio/wav'],
  ['mp3', 'audio/mpeg'],
  ['m4a', 'audio/mp4'],
  ['ogg', 'audio/ogg'],
]);

export function audioContentType(name) {
  return audioTypes.get(name.match(/\.([^.]+)$/)?.[1].toLowerCase());
}

export function uploadContentType(name) {
  const trackDataSuffix = '.track-data.v2.json';
  if (name === 'running-order.v2.json' ||
    (name.endsWith(trackDataSuffix) && audioContentType(name.slice(0, -trackDataSuffix.length)))) {
    return 'application/json';
  }
  return audioContentType(name);
}

export function validUploadPath(path) {
  return path.length > 0 && path.split('/').every((part) =>
    part.length > 0 && part !== '.' && part !== '..' &&
    !Array.from(part).some((character) => character === '\\' || character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  );
}
