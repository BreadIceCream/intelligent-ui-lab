import { geoEquirectangular, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import land from 'world-atlas/land-110m.json';

// 与地点共用 360 × 180 的经纬网。先在反经线裁切，防止陆地轮廓横穿整幅地图。
const topology = land as unknown as Parameters<typeof feature>[0];
const projection = geoEquirectangular().translate([180, 90]).scale(180 / Math.PI);
export const worldPath = geoPath(projection)(feature(topology, topology.objects.land));
