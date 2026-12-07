/**
 * 地图适配层。
 *
 * 当前页面默认使用离线演示地图，保证无网络、无 Key 也能演示。
 * 正式接入高德时，由后端或本地配置提供 apiKey，并在此处切换到 AMap。
 */

export function buildAmapScriptUrl({ apiKey, securityCode = "" }) {
  if (!apiKey) {
    throw new Error("缺少高德地图 API Key");
  }
  const params = new URLSearchParams({
    v: "2.0",
    key: apiKey,
  });
  if (securityCode) {
    params.set("securityJsCode", securityCode);
  }
  return `https://webapi.amap.com/maps?${params.toString()}`;
}

export function loadAmapSdk({ apiKey, securityCode = "" }) {
  if (window.AMap) {
    return Promise.resolve(window.AMap);
  }

  if (securityCode) {
    window._AMapSecurityConfig = { securityJsCode: securityCode };
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = buildAmapScriptUrl({ apiKey, securityCode });
    script.async = true;
    script.onload = () => {
      if (window.AMap) resolve(window.AMap);
      else reject(new Error("高德地图 SDK 已加载，但 window.AMap 不存在"));
    };
    script.onerror = () => reject(new Error("高德地图 SDK 加载失败"));
    document.head.appendChild(script);
  });
}

export function createMapAdapterOptions(mode = "event") {
  return {
    provider: "demo",
    mode,
    viewMode: "2D",
    center: [121.4737, 31.23042],
    zoom: 16,
    layers: {
      roads: true,
      buildings: true,
      satellite: false,
      roi: true,
      noFly: true,
      safeCorridor: true,
      route: mode === "route",
    },
    coordinateSystems: {
      storage: "WGS84",
      display: "GCJ02",
    },
  };
}

export const MAP_ADAPTER_CONTRACT = {
  async init(container, options) {
    throw new Error("MapAdapter.init must be implemented");
  },
  setMode(mode) {},
  setLayer(name, visible) {},
  setCenter(lngLat) {},
  fitBounds(bounds) {},
  drawRoi(geojson) {},
  drawNoFlyZones(geojson) {},
  drawSafeCorridors(geojson) {},
  drawRoute(waypoints) {},
  clearOverlays(kind) {},
  onWaypointAdded(callback) {
    return () => {};
  },
  destroy() {},
};
