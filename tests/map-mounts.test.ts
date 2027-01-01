import { describe, it, expect } from 'vitest';
import { MAP_IDS, getMap } from '../shared/maps/registry';
import { scaleMap } from '../shared/maps/scale';
import { mountingSurfaces, mountSign } from '../src/visual/mounts';
import { floorContacts } from '../src/visual/mapBuilder';

describe('signs and floor contacts', () => {
  for (const scale of [1,1.6]) it('finds real supports on every map at scale '+scale, () => {
    let signs = 0;
    for(const id of MAP_IDS) {
      const map = scaleMap(getMap(id),scale), walls = mountingSurfaces(map);
      for(const s of map.signs ?? []) {
        const mount = mountSign(s,walls);
        expect(mount, id+' '+s.id).toBeDefined();
        for(const anchor of mount!.anchors) expect(walls.some(b=>b.id===anchor)).toBe(true);
        if(scale===1.6 && s.id==='sign-records') expect(mount?.rail?.length).toBe(2);
        if(s.id==='sign-dodgems') expect(mount!.postY).toBeGreaterThan(s.position.y);
        signs++;
      }
      const mesh=floorContacts(map);
      const positions=mesh.geometry.getAttribute('position');
      expect(positions.count, id).toBeGreaterThan(0);
      expect(positions.array.every(Number.isFinite)).toBe(true);
      expect(mesh.material.depthWrite).toBe(false);
      mesh.geometry.dispose();mesh.material.dispose();
    }
    expect(signs).toBe(64);
  });
});
