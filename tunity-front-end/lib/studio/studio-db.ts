/** Browser-local studio storage (IndexedDB), scoped by signed-in user. */

type Store = "projects" | "pieces" | "clips";
const NAME = "tunity-studio";

let opening: Promise<IDBDatabase> | undefined;
function open() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("This browser cannot store studio data."));
    // Version 2 adds saved clips; upgrading only creates the missing store.
    const request = indexedDB.open(NAME, 2);
    request.onupgradeneeded = () => {
      for (const store of ["projects", "pieces", "clips"]) {
        if (!request.result.objectStoreNames.contains(store))
          request.result.createObjectStore(store, { keyPath: "id" }).createIndex("uid", "uid");
      }
    };
    request.onsuccess = () => {
      // Let a newer version in another tab upgrade instead of waiting on this one.
      request.result.onversionchange = () => { request.result.close(); opening = undefined; };
      resolve(request.result);
    };
    request.onerror = () => { opening = undefined; reject(request.error); };
    request.onblocked = () => { opening = undefined; reject(new Error("Close other Tunity tabs, then reload, to finish updating saved data.")); };
  });
  return opening;
}

function done<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listStudio<T>(store: Store, uid: string): Promise<T[]> {
  const db = await open();
  return done(db.transaction(store).objectStore(store).index("uid").getAll(uid)) as Promise<T[]>;
}

export async function putStudio<T extends { id: string; uid: string }>(store: Store, item: T) {
  const db = await open();
  await done(db.transaction(store, "readwrite").objectStore(store).put(item));
}

export async function deleteStudio(store: Store, id: string) {
  const db = await open();
  await done(db.transaction(store, "readwrite").objectStore(store).delete(id));
}
