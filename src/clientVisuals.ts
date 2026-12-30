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
