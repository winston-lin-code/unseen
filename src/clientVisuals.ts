export interface DisposableClientResource {
  dispose():void;
}

/** Owns only resources explicitly registered by one dynamic scene object. */
export class ClientResourceOwner {
  private readonly resources=new Set<DisposableClientResource>();
  private disposed=false;

  own<T extends DisposableClientResource>(resource:T):T {
    if(this.disposed)throw new Error('Cannot add a resource to a disposed owner');
    this.resources.add(resource);
    return resource;
  }

  dispose() {
    if(this.disposed)return;
    this.disposed=true;
    for(const resource of this.resources)resource.dispose();
    this.resources.clear();
  }
}

export function shouldReplaceCachedKind<T>(cachedKind:T|undefined,nextKind:T) {
  return cachedKind!==nextKind;
}

export function calculateRenderPixelRatio(devicePixelRatio:number,renderScale:number) {
  const safeDeviceRatio=Number.isFinite(devicePixelRatio)&&devicePixelRatio>0?devicePixelRatio:1;
  const safeScale=Number.isFinite(renderScale)?renderScale:1;
  const baseRatio=Math.max(.7,Math.min(1.5,safeDeviceRatio));
  const scale=Math.max(.7,Math.min(1,safeScale));
  return Math.max(.7,baseRatio*scale);
}
