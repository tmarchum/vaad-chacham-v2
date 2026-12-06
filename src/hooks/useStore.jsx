import { useState, useEffect, useCallback, useRef, createContext, useContext } from 'react'
import store from '@/data/supabaseStore'
import { supabase } from '@/lib/supabase'
import { TABLE_MAP } from '@/data/supabaseStore'
import { useAuth, BUILDINGS_CACHE } from '@/hooks/useAuth'
import { listCacheGet, listCacheHas, listCachePut } from '@/lib/listCache'

// Coming back to a screen shows the rows it had last time at once, while a
// fresh copy loads in the background — every round trip to the database is
// slow, and re-downloading a list you saw a moment ago was most of the wait.
// Local changes write through to the memory (lib/listCache).
const listCache = { get: listCacheGet, has: listCacheHas }
const cachePut = listCachePut

export function useCollection(collectionName, filters = {}) {
  const collection = store[collectionName]
  const filtersKey = JSON.stringify(filters)
  const key = `${collectionName}|${filtersKey}`
  const keyRef = useRef(key)
  keyRef.current = key
  const [data, setDataState] = useState(() => listCache.get(key) || [])
  const [isLoading, setIsLoading] = useState(() => !listCache.has(key))
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState(null)

  // Every local change goes to the shared memory too, so the next visit
  // does not show rows from before the change.
  const setData = useCallback((next) => {
    setDataState((prev) => {
      const value = typeof next === 'function' ? next(prev) : next
      cachePut(keyRef.current, value)
      return value
    })
  }, [])

  const refresh = useCallback(async () => {
    if (!collection) { setIsLoading(false); return }
    const k = key
    const cached = listCache.get(k)
    if (cached) setDataState(cached)
    else setIsLoading(true)
    try {
      let items = await collection.list(filters)
      // Nothing changed since last time: keep the same array, so screens that
      // react to new data (forms, selections) are not reset under the user.
      if (cached && JSON.stringify(cached) === JSON.stringify(items)) items = cached
      cachePut(k, items)
      // An answer for filters that already changed must not overwrite the screen.
      if (keyRef.current !== k) return
      setDataState(items)
      setError(null)
    } catch(e) {
      console.error('useCollection error:', e)
      if (keyRef.current !== k) return
      if (!cached) setDataState([])
      setError(e)
    } finally {
      if (keyRef.current === k) setIsLoading(false)
    }
  }, [collection, key])

  useEffect(() => { refresh() }, [refresh])

  // Mutations merge the returned row into local state instead of re-downloading
  // the entire table (the store already returns the normalized row). A null
  // result (store error) falls back to a full refresh to stay consistent.
  const create = useCallback(async (itemData, opts) => {
    setIsSaving(true)
    try {
      const newItem = await collection.create(itemData, opts)
      if (newItem) setData((prev) => [newItem, ...prev])
      else await refresh()
      return newItem
    } finally {
      setIsSaving(false)
    }
  }, [collection, refresh])

  // opts.silent suppresses the per-row success toast — pass it when updating
  // rows in a loop and showing one summary toast instead.
  const update = useCallback(async (id, itemData, opts) => {
    setIsSaving(true)
    try {
      const updated = await collection.update(id, itemData, opts)
      if (updated) setData((prev) => prev.map((it) => (it.id === id ? updated : it)))
      else await refresh()
      return updated
    } finally {
      setIsSaving(false)
    }
  }, [collection, refresh])

  const remove = useCallback(async (id) => {
    setIsSaving(true)
    try {
      const removed = await collection.remove(id)
      if (removed) setData((prev) => prev.filter((it) => it.id !== id))
      else await refresh()
      return removed
    } finally {
      setIsSaving(false)
    }
  }, [collection, refresh])

  const bulkCreate = useCallback(async (items) => {
    if (!items?.length) return []
    setIsSaving(true)
    try {
      const result = await collection.bulkCreate(items)
      await refresh()
      return result
    } catch (e) {
      console.error('bulkCreate error:', e)
      return []
    } finally {
      setIsSaving(false)
    }
  }, [collection, refresh])

  const bulkUpdate = useCallback(async (ids, itemData, opts) => {
    if (!ids?.length) return []
    setIsSaving(true)
    try {
      const result = await collection.bulkUpdate(ids, itemData, opts)
      await refresh()
      return result
    } catch (e) {
      console.error('bulkUpdate error:', e)
      return []
    } finally {
      setIsSaving(false)
    }
  }, [collection, refresh])

  return { data, isLoading, isSaving, error, create, update, remove, refresh, bulkCreate, bulkUpdate }
}

export function useRealtimeCollection(collectionName, filters = {}) {
  const result = useCollection(collectionName, filters)
  const { refresh } = result
  const filtersKey = JSON.stringify(filters)

  useEffect(() => {
    const tableName = TABLE_MAP[collectionName] || collectionName
    // A unique name per mount: two screens (or a quick back-and-forth) asking for
    // the same table used to share one channel, and the first one's cleanup
    // tore down the second one's live updates.
    const channelName = `rt-${tableName}-${filtersKey}-${Math.random().toString(36).slice(2, 8)}`
    // Scope the realtime subscription to the building when one is given —
    // otherwise every change in any building re-fetches the table for every
    // connected client.
    const sub = { event: '*', schema: 'public', table: tableName }
    if (filters.building_id) sub.filter = `building_id=eq.${filters.building_id}`
    const channel = supabase
      .channel(channelName)
      .on('postgres_changes', sub, () => {
        refresh()
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionName, filtersKey, refresh])

  return result
}

// BuildingContext — selected building persists
const BuildingContext = createContext(null)
const SELECTED_BUILDING_KEY = 'vc_selectedBuilding'

export function BuildingProvider({ children }) {
  const { user } = useAuth()
  const { data: fresh, isLoading: loadingFresh, refresh: refreshBuildings } = useCollection('buildings')

  // The buildings list from the last visit on this device, shown at once while
  // the real list loads (one round trip less before any screen can start).
  const [saved] = useState(() => {
    try {
      const c = JSON.parse(localStorage.getItem(BUILDINGS_CACHE) || 'null')
      return c?.uid && c.uid === user?.id && Array.isArray(c.rows) ? c.rows : null
    } catch { return null }
  })
  useEffect(() => {
    if (loadingFresh || !user?.id) return
    try { localStorage.setItem(BUILDINGS_CACHE, JSON.stringify({ uid: user.id, rows: fresh })) } catch { /* full or blocked */ }
  }, [fresh, loadingFresh, user?.id])
  // Once the real list has rows it always wins (a later refresh keeps them).
  const buildings = fresh.length || !saved || !loadingFresh ? fresh : saved
  const isLoading = loadingFresh && !fresh.length && !saved
  const [selectedBuildingId, setSelectedBuildingId] = useState(() => {
    return localStorage.getItem(SELECTED_BUILDING_KEY) || null
  })

  useEffect(() => {
    if (!isLoading && buildings.length > 0 && !selectedBuildingId) {
      // Land on a live building; a dormant one is opened only on purpose.
      setSelectedBuildingId((buildings.find((b) => (b.is_active ?? b.isActive) !== false) || buildings[0]).id)
    }
  }, [buildings, isLoading, selectedBuildingId])

  const selectedBuilding = buildings.find((b) => b.id === selectedBuildingId) ?? null

  const setSelectedBuilding = useCallback((idOrBuilding) => {
    const id = typeof idOrBuilding === 'string' ? idOrBuilding : idOrBuilding?.id
    setSelectedBuildingId(id)
    if (id) localStorage.setItem(SELECTED_BUILDING_KEY, id)
    else localStorage.removeItem(SELECTED_BUILDING_KEY)
  }, [])

  return (
    <BuildingContext.Provider value={{ selectedBuilding, setSelectedBuilding, buildings, isLoading, refreshBuildings }}>
      {children}
    </BuildingContext.Provider>
  )
}

export function useBuildingContext() {
  const context = useContext(BuildingContext)
  if (!context) throw new Error('useBuildingContext must be used within a BuildingProvider')
  return context
}
