import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTheme2 } from '@grafana/ui';
import * as THREE from 'three';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import world from 'world-atlas/land-110m.json';
import type { QueryRow, SiteHealth, SiteSelection } from '../types';
import { equipmentBySite, powerSource, readingTime, type EquipmentMetric } from './global-sites';

const MAP_LIMIT = 1000;
const GLOBE_ROTATION_SPEED = 0.3; // radians per second

const COLORS: Record<SiteHealth['status'], string> = {
  online: '#73bf69',
  offline: '#f2495c',
  stale: '#f2cc0c',
  missing: '#8e9ba8',
};

function coordinates(site: SiteHealth): site is SiteHealth & { latitude: number; longitude: number } {
  return site.latitude !== null && site.longitude !== null
    && Number.isFinite(site.latitude) && Number.isFinite(site.longitude)
    && Math.abs(site.latitude) <= 90 && Math.abs(site.longitude) <= 180;
}

function position(latitude: number, longitude: number): THREE.Vector3 {
  const lat = THREE.MathUtils.degToRad(latitude);
  const lon = THREE.MathUtils.degToRad(longitude);
  return new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon));
}

// The earth image is static; draw it once and reuse it for every globe instance.
let earthCanvas: HTMLCanvasElement | undefined;

function createEarthTexture(): THREE.CanvasTexture {
  earthCanvas ??= drawEarthCanvas();
  const texture = new THREE.CanvasTexture(earthCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function drawEarthCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1024;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Canvas is unavailable.');
  }
  context.fillStyle = '#102b3c';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = '#315064';
  context.lineWidth = 2;
  for (let lon = -180; lon <= 180; lon += 30) {
    const x = (lon + 180) / 360 * canvas.width;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, canvas.height);
    context.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = (90 - lat) / 180 * canvas.height;
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(canvas.width, y);
    context.stroke();
  }
  const topology: Topology<{ land: GeometryCollection }> = {
    type: 'Topology',
    arcs: world.arcs,
    transform: {
      scale: [world.transform.scale[0], world.transform.scale[1]],
      translate: [world.transform.translate[0], world.transform.translate[1]],
    },
    objects: {
      land: {
        type: 'GeometryCollection',
        geometries: world.objects.land.geometries.map(item => ({ type: 'MultiPolygon', arcs: item.arcs })),
      },
    },
  };
  const geometries = feature(topology, topology.objects.land).features.map(item => item.geometry);
  context.fillStyle = '#84939d';
  geometries.forEach(geometry => {
    if (!geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) {
      return;
    }
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    polygons.forEach(polygon => {
      context.beginPath();
      polygon.forEach(ring => {
        ring.forEach(([lon, lat], index) => {
          const x = (lon + 180) / 360 * canvas.width;
          const y = (90 - lat) / 180 * canvas.height;
          if (index === 0) {
            context.moveTo(x, y);
          } else {
            context.lineTo(x, y);
          }
        });
        context.closePath();
      });
      context.fill('evenodd');
    });
  });
  return canvas;
}

function createGlobeHaloTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Canvas is unavailable.');
  }
  const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, 'rgba(55, 170, 230, 0)');
  gradient.addColorStop(0.82, 'rgba(55, 170, 230, 0)');
  gradient.addColorStop(0.86, 'rgba(55, 170, 230, 0.42)');
  gradient.addColorStop(0.92, 'rgba(35, 115, 190, 0.16)');
  gradient.addColorStop(1, 'rgba(35, 115, 190, 0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function SiteGlobe({ sites, selected, onSelect, focusSiteId, showControls = true, equipment, equipmentUnavailable = false }: {
  sites: SiteHealth[];
  selected: SiteSelection | null;
  onSelect: (site: SiteHealth) => void;
  focusSiteId?: string;
  showControls?: boolean;
  equipment?: QueryRow[];
  equipmentUnavailable?: boolean;
}) {
  const theme = useTheme2();
  const validSites = useMemo(() => sites.filter(coordinates), [sites]);
  const located = useMemo(() => validSites.slice(0, MAP_LIMIT), [validSites]);
  const metricsBySite = useMemo(() => equipmentBySite(equipment ?? []), [equipment]);
  const [hover, setHover] = useState<{ serialNo: string; x: number; y: number } | null>(null);
  const mapKey = JSON.stringify(located.map(site => [site.serial_no, site.latitude, site.longitude, site.status]));
  const currentSites = useRef(located);
  const selectSite = useRef(onSelect);
  currentSites.current = located;
  selectSite.current = onSelect;
  const containerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<THREE.Group | null>(null);
  const focusRef = useRef(focusSiteId);
  focusRef.current = focusSiteId;
  const [error, setError] = useState('');

  useEffect(() => {
    const container = containerRef.current;
    const mapSites = currentSites.current;
    if (!container || mapSites.length === 0) {
      return;
    }
    setHover(null);
    let renderer: THREE.WebGLRenderer;
    let texture: THREE.CanvasTexture | undefined;
    let haloTexture: THREE.CanvasTexture | undefined;
    try {
      texture = createEarthTexture();
      haloTexture = createGlobeHaloTexture();
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch (cause) {
      texture?.dispose();
      haloTexture?.dispose();
      setError(`Unable to render the globe: ${cause instanceof Error ? cause.message : String(cause)}`);
      return;
    }
    setError('');
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const haloMaterial = new THREE.SpriteMaterial({ map: haloTexture, transparent: true, depthWrite: false });
    const halo = new THREE.Sprite(haloMaterial);
    halo.position.z = -0.05;
    halo.scale.set(2.48, 2.48, 1);
    scene.add(halo);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    const globe = new THREE.Group();
    globeRef.current = globe;
    scene.add(globe);
    const geometry = new THREE.SphereGeometry(1, 64, 32);
    const earthMaterial = new THREE.MeshBasicMaterial({ map: texture });
    const earth = new THREE.Mesh(geometry, earthMaterial);
    globe.add(earth);
    const dotGeometry = new THREE.SphereGeometry(0.018, 12, 8);
    const ringGeometry = new THREE.RingGeometry(0.031, 0.039, 32);
    const markers: Array<THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>> = [];
    const rings: Array<{ site: SiteHealth; mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> }> = [];
    mapSites.forEach(site => {
      const direction = position(site.latitude, site.longitude);
      const marker = new THREE.Mesh(dotGeometry, new THREE.MeshBasicMaterial({
        color: COLORS[site.status], transparent: true,
      }));
      marker.position.copy(direction).multiplyScalar(1.015);
      marker.userData.serialNo = site.serial_no;
      globe.add(marker);
      markers.push(marker);
      if (site.status === 'offline' || site.status === 'stale') {
        const ring = new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({
          color: COLORS[site.status], transparent: true, depthWrite: false,
        }));
        ring.position.copy(direction).multiplyScalar(1.025);
        ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), direction);
        ring.userData.serialNo = site.serial_no;
        globe.add(ring);
        rings.push({ site, mesh: ring });
      }
    });
    const first = mapSites.find(site => site.serial_no === focusRef.current) ?? mapSites[0];
    globe.quaternion.setFromUnitVectors(position(first.latitude, first.longitude), new THREE.Vector3(0, 0, 1));
    const resize = () => {
      const width = Math.max(container.clientWidth, 1);
      const height = Math.max(container.clientHeight, 1);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.position.z = 3.3 / Math.min(1, camera.aspect);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    let animation = 0;
    let pointer: { x: number; y: number; startX: number; startY: number; moved: boolean } | null = null;
    let lastFrame: number | undefined;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const rotationAxis = new THREE.Vector3(0, 1, 0);
    const rotation = new THREE.Quaternion();
    let hoveredSerialNo: string | undefined;
    const render = (time: number) => {
      // Spin continuously (about one turn every 20 s); pause only while dragging, hovering a site or when the tab is hidden.
      if (lastFrame !== undefined && !pointer && !hoveredSerialNo && !document.hidden) {
        const elapsed = Math.min((time - lastFrame) / 1000, 0.1);
        globe.quaternion.premultiply(rotation.setFromAxisAngle(rotationAxis, elapsed * GLOBE_ROTATION_SPEED));
      }
      lastFrame = time;
      markers.forEach((marker, index) => {
        marker.material.opacity = mapSites[index].status === 'offline' && !reducedMotion.matches
          ? 0.45 + 0.55 * (Math.sin(time / 300) + 1) / 2 : 1;
        marker.scale.setScalar(mapSites[index].serial_no === focusRef.current ? 1.8 : 1);
      });
      rings.forEach(({ site, mesh }) => {
        const pulse = site.status === 'offline' && !reducedMotion.matches ? (Math.sin(time / 300) + 1) / 2 : 1;
        mesh.material.opacity = 0.5 + 0.5 * pulse;
        mesh.scale.setScalar((site.serial_no === focusRef.current ? 1.2 : 1) * (0.9 + pulse * 0.2));
      });
      renderer.render(scene, camera);
      animation = requestAnimationFrame(render);
    };
    animation = requestAnimationFrame(render);
    const hitSite = (event: PointerEvent) => {
      const bounds = renderer.domElement.getBoundingClientRect();
      if (!bounds.width || !bounds.height) {
        return undefined;
      }
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      const world = new THREE.Vector3();
      let closest: { serialNo: string; distance: number; depth: number } | undefined;
      globe.updateMatrixWorld(true);
      camera.updateMatrixWorld();
      for (const marker of markers) {
        marker.getWorldPosition(world);
        if (world.dot(camera.position) <= world.lengthSq()) {
          continue;
        }
        world.project(camera);
        const distance = Math.hypot((world.x + 1) * bounds.width / 2 - x, (1 - world.y) * bounds.height / 2 - y);
        if (distance <= 10 && (!closest || distance < closest.distance
            || (distance === closest.distance && world.z < closest.depth))) {
          closest = { serialNo: marker.userData.serialNo, distance, depth: world.z };
        }
      }
      return closest?.serialNo;
    };
    const clearHover = () => {
      hoveredSerialNo = undefined;
      renderer.domElement.style.cursor = '';
      setHover(null);
    };
    const down = (event: PointerEvent) => {
      clearHover();
      pointer = { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, moved: false };
      renderer.domElement.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (!pointer) {
        if (event.pointerType === 'touch') {
          return;
        }
        const serialNo = hitSite(event);
        if (!serialNo) {
          if (hoveredSerialNo) {
            clearHover();
          }
          return;
        }
        const bounds = renderer.domElement.getBoundingClientRect();
        const x = event.clientX - bounds.left;
        const y = event.clientY - bounds.top;
        hoveredSerialNo = serialNo;
        renderer.domElement.style.cursor = 'pointer';
        setHover({ serialNo, x, y });
        return;
      }
      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      if (Math.abs(event.clientX - pointer.startX) + Math.abs(event.clientY - pointer.startY) > 4) {
        pointer.moved = true;
      }
      globe.quaternion.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(dy * 0.008, dx * 0.008, 0)));
      pointer.x = event.clientX;
      pointer.y = event.clientY;
    };
    const up = (event: PointerEvent) => {
      if (pointer && !pointer.moved) {
        const serialNo = hitSite(event);
        const site = currentSites.current.find(item => item.serial_no === serialNo);
        if (site) {
          selectSite.current(site);
        }
      }
      pointer = null;
    };
    const cancel = () => { pointer = null; clearHover(); };
    const canvas = renderer.domElement;
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('pointerleave', clearHover);
    return () => {
      cancelAnimationFrame(animation);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('pointerleave', clearHover);
      markers.forEach(marker => marker.material.dispose());
      rings.forEach(({ mesh }) => mesh.material.dispose());
      dotGeometry.dispose();
      ringGeometry.dispose();
      geometry.dispose();
      earthMaterial.dispose();
      texture?.dispose();
      haloMaterial.dispose();
      haloTexture?.dispose();
      renderer.renderLists.dispose();
      renderer.dispose();
      // Release the WebGL context immediately; otherwise contexts accumulate on each rebuild.
      renderer.forceContextLoss();
      globeRef.current = null;
      canvas.remove();
    };
  }, [mapKey]);

  useEffect(() => {
    const site = currentSites.current.find(item => item.serial_no === focusSiteId);
    if (site && globeRef.current) {
      globeRef.current.quaternion.setFromUnitVectors(position(site.latitude, site.longitude), new THREE.Vector3(0, 0, 1));
    }
  }, [focusSiteId]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const tooltip = tooltipRef.current;
    if (!hover || !container || !tooltip) {
      return;
    }
    const left = hover.x + 12 + tooltip.offsetWidth <= container.clientWidth
      ? hover.x + 12 : hover.x - tooltip.offsetWidth - 12;
    const top = hover.y + 12 + tooltip.offsetHeight <= container.clientHeight
      ? hover.y + 12 : hover.y - tooltip.offsetHeight - 12;
    tooltip.style.left = `${Math.max(0, Math.min(left, container.clientWidth - tooltip.offsetWidth))}px`;
    tooltip.style.top = `${Math.max(0, Math.min(top, container.clientHeight - tooltip.offsetHeight))}px`;
  }, [hover, sites, equipment, equipmentUnavailable]);

  const hoveredSite = hover && located.find(site => site.serial_no === hover.serialNo);
  const metrics = hoveredSite ? metricsBySite.get(hoveredSite.serial_no) ?? [] : [];
  const equipmentValue = (kind: EquipmentMetric['metric']) => {
    if (!equipment) {
      return equipmentUnavailable ? 'Unavailable' : 'Loading…';
    }
    const matching = metrics.filter(metric => metric.metric === kind);
    const available = matching.filter(metric => metric.available);
    const visible = available.length ? available : matching.slice(0, 1);
    return visible.length ? visible.map(metric => visible.length > 1 ? `${metric.name}: ${metric.value}` : metric.value).join(', ') : '—';
  };
  const lastReading = hoveredSite?.lastReadingAt == null ? undefined : readingTime(hoveredSite.lastReadingAt);
  if (located.length === 0) {
    return <div className="sb-map-empty">No selected sites have usable latitude and longitude coordinates.</div>;
  }
  return <div className="sb-globe-wrap">
    {error && <div role="alert" className="sb-globe-error">{error}</div>}
    <div className="sb-globe-area">
      <div ref={containerRef} className="sb-globe-canvas" aria-label="Interactive globe of selected sites" />
      {hover && hoveredSite && <div ref={tooltipRef} role="tooltip" className="sb-globe-tooltip" style={{
        background: theme.components.tooltip.background,
        color: theme.components.tooltip.text,
        borderColor: theme.colors.border.medium,
      }}>
        <strong>{hoveredSite.site_name || hoveredSite.ip_address}</strong>
        <div>IP: {hoveredSite.ip_address}</div>
        <div>Serial: {hoveredSite.serial_no}</div>
        {hoveredSite.city && <div>City: {hoveredSite.city}</div>}
        <div>Latitude: {hoveredSite.latitude}</div>
        <div>Longitude: {hoveredSite.longitude}</div>
        <div>Status: {hoveredSite.status}</div>
        <div>Last reading: {hoveredSite.lastReadingAt == null ? 'No reading'
          : lastReading === undefined ? hoveredSite.lastReadingAt : new Date(lastReading).toLocaleString()}</div>
        <div>Active alarms: {hoveredSite.activeAlarmCount.toLocaleString()}</div>
        <div>Fuel: {equipmentValue('fuel')}</div>
        <div>Power source: {!equipment ? equipmentUnavailable ? 'Unavailable' : 'Loading…' : powerSource(metrics)}</div>
        <div>Power draw: {equipmentValue('power')}</div>
      </div>}
    </div>
    {showControls && <><div className="sb-map-legend">
      {(['online', 'offline', 'stale', 'missing'] as const).map(status => <span key={status}>
        <i style={{ backgroundColor: COLORS[status] }} />{status}{status === 'offline' ? ' (blinking ring)' : status === 'stale' ? ' (yellow ring)' : ''}
      </span>)}
    </div>
    <label className="sb-globe-picker">
      Select a site
      <select value={selected?.kind === 'site' ? selected.id : ''} onChange={event => {
        const site = located.find(item => item.serial_no === event.target.value);
        if (site) {
          onSelect(site);
        }
      }}>
        <option value="">Choose a site</option>
        {located.map(site => <option key={site.serial_no} value={site.serial_no}>{site.ip_address} ({site.status})</option>)}
      </select>
    </label>
    {validSites.length > MAP_LIMIT && <small className="sb-map-limit-notice">
      Showing {MAP_LIMIT.toLocaleString()} of {validSites.length.toLocaleString()} sites with coordinates.
    </small>}</>}
  </div>;
}
