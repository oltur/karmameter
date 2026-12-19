// A fake `google.maps` injected before any app code runs.
//
// Two reasons this is stubbed rather than driven for real:
//   1. Every `new google.maps.Map(...)` is a billable Dynamic Maps load, so a
//      test suite hitting the real API would quietly cost money per run.
//   2. Tiles, geocoding and 3D meshes are network-dependent and would make
//      the suite flaky for reasons that have nothing to do with this app.
//
// Because HomePage.loadGoogleMaps() short-circuits when window.google.maps
// already exists, injecting this means the Maps script is never requested at
// all - the app simply initialises against the stub.
//
// The stub records what the app asked for (tilt, centre, zoom, markers) on
// window.__mapsStub so assertions can check behaviour rather than pixels.
window.__mapsStub = {
  mapsConstructed: 0,
  tiltCalls: [],
  zoomCalls: [],
  centerCalls: [],
  markers: [],
  circles: [],
  infoWindowOpens: 0,
  importedLibraries: [],
  lastMapOptions: null,
};

(function installMapsStub() {
  const stub = window.__mapsStub;

  function LatLng(lat, lng) {
    this._lat = lat;
    this._lng = lng;
  }
  LatLng.prototype.lat = function lat() { return this._lat; };
  LatLng.prototype.lng = function lng() { return this._lng; };

  function coordOf(value, key) {
    if (!value) return null;
    const v = value[key];
    return typeof v === 'function' ? v.call(value) : v;
  }

  class FakeMap {
    constructor(element, options) {
      stub.mapsConstructed += 1;
      stub.lastMapOptions = options ? JSON.parse(JSON.stringify({
        zoom: options.zoom,
        mapId: options.mapId,
        mapTypeControl: options.mapTypeControl,
        streetViewControl: options.streetViewControl,
      })) : null;
      this.element = element;
      this._tilt = 0;
      this._zoom = (options && options.zoom) || 15;
      this._center = options && options.center;
      this._options = Object.assign({}, options);
      this.controls = {};
      // ControlPosition values below are plain numbers; give every slot an
      // array so `controls[pos].push(node)` works like the real API.
      for (let i = 0; i < 16; i += 1) this.controls[i] = [];
      this._listeners = {};
    }
    setTilt(t) { this._tilt = t; stub.tiltCalls.push(t); }
    getTilt() {
      // The real API clamps tilt by zoom (45 from z14 up, easing to a floor
      // of 30 below ~z10). Mirrored so tests see realistic values.
      if (this._zoom >= 14) return this._tilt;
      if (this._tilt === 0) return 0;
      return Math.max(30, Math.round(this._tilt * (this._zoom / 14) * 100) / 100);
    }
    setZoom(z) { this._zoom = z; stub.zoomCalls.push(z); }
    getZoom() { return this._zoom; }
    setCenter(c) {
      this._center = c;
      stub.centerCalls.push({ lat: coordOf(c, 'lat'), lng: coordOf(c, 'lng') });
    }
    getCenter() { return this._center; }
    setOptions(o) { Object.assign(this._options, o); }
    getOptions() { return this._options; }
  }

  class FakeCircle {
    constructor(opts) { this._opts = Object.assign({}, opts); stub.circles.push(this); }
    setRadius(r) { this._opts.radius = r; }
    getRadius() { return this._opts.radius; }
    setCenter(c) { this._opts.center = c; }
  }

  class FakeInfoWindow {
    constructor() { this._content = ''; }
    setContent(c) { this._content = c; }
    getContent() { return this._content; }
    open() { stub.infoWindowOpens += 1; }
    close() {}
  }

  class FakeGeocoder {
    geocode(request, callback) {
      // Deterministic: any address resolves to Amsterdam, so an address
      // search can be asserted without a network round-trip.
      callback([{ geometry: { location: new LatLng(52.3676, 4.9041) } }], 'OK');
    }
  }

  // AdvancedMarkerElement is a real custom element in the live API, and the
  // app calls appendChild/addEventListener on it - so back it with an actual
  // DOM element rather than a plain object.
  function AdvancedMarkerElement(options = {}) {
    const el = document.createElement('gmp-advanced-marker');
    el.map = options.map || null;
    el.position = options.position || null;
    el.gmpClickable = !!options.gmpClickable;
    stub.markers.push(el);
    return el;
  }

  const google = {
    maps: {
      Map: FakeMap,
      Circle: FakeCircle,
      InfoWindow: FakeInfoWindow,
      Geocoder: FakeGeocoder,
      LatLng,
      Size: function Size(w, h) { this.width = w; this.height = h; },
      Point: function Point(x, y) { this.x = x; this.y = y; },
      marker: { AdvancedMarkerElement },
      MapTypeControlStyle: { HORIZONTAL_BAR: 1, DEFAULT: 0 },
      ControlPosition: {
        TOP_LEFT: 1, TOP_CENTER: 2, TOP_RIGHT: 3,
        LEFT_BOTTOM: 6, RIGHT_BOTTOM: 9, BOTTOM_CENTER: 11,
      },
      event: {
        addListener(target, type, handler) {
          if (target && target._listeners) {
            target._listeners[type] = target._listeners[type] || [];
            target._listeners[type].push(handler);
          }
          return { remove() {} };
        },
        removeListener() {},
        trigger() {},
      },
      importLibrary(name) {
        stub.importedLibraries.push(name);
        // Photorealistic 3D is not exercised by these tests; resolving with
        // an empty namespace keeps the code path from throwing if selected.
        return Promise.resolve({});
      },
    },
  };

  // Preserve google.accounts if the identity shim installed it first.
  window.google = Object.assign(window.google || {}, google);
}());
