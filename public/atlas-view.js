const RAD = Math.PI / 180;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const wrapLongitude = (lon) => ((lon + 180) % 360 + 360) % 360 - 180;

export function globeView([lon, lat]) {
  return {
    yaw: wrapLongitude(-lon - 90) * RAD,
    pitch: clamp(lat, -76, 76) * RAD,
  };
}

export function cameraCoordinate({ yaw, pitch }) {
  return [wrapLongitude(-yaw / RAD - 90), pitch / RAD];
}

export function shortestYaw(from, to) {
  return from + wrapLongitude((to - from) / RAD) * RAD;
}

export function insetPosition([lon, lat], width, height) {
  return [((lon + 180) / 360) * width, ((90 - lat) / 180) * height];
}

export function insetCoordinate([x, y], width, height) {
  return [wrapLongitude(x * 360 / width - 180), clamp(90 - y * 180 / height, -90, 90)];
}

export function cityExtent([lon, lat], coordinates) {
  const longitude = coordinates.map(([lng]) => lon + wrapLongitude(lng - lon));
  const latitude = coordinates.map(([, latitude]) => latitude);
  const west = Math.min(lon - .035, ...longitude);
  const east = Math.max(lon + .035, ...longitude);
  const south = Math.min(lat - .03, ...latitude);
  const north = Math.max(lat + .03, ...latitude);
  const padX = (east - west) * .24;
  const padY = (north - south) * .24;
  return { west: west - padX, east: east + padX, south: south - padY, north: north + padY };
}

export function localPosition([lon, lat], extent, width, height) {
  const center = (extent.west + extent.east) / 2;
  const longitude = center + wrapLongitude(lon - center);
  return [
    (longitude - extent.west) / (extent.east - extent.west) * width,
    (extent.north - lat) / (extent.north - extent.south) * height,
  ];
}
