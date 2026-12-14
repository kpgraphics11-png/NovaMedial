import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { User, UserLocationRecord, WebPlaceResult } from '../types/index.ts';
import { api } from '../services/api.ts';

interface LiveMapViewProps {
  currentUser: User;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const LiveMapView: React.FC<LiveMapViewProps> = ({ currentUser, showToast }) => {
  const [myLocation, setMyLocation] = useState<UserLocationRecord | null>(null);
  const [focusedCoords, setFocusedCoords] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [isLocating, setIsLocating] = useState(true);
  const [placeQuery, setPlaceQuery] = useState('');
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [places, setPlaces] = useState<WebPlaceResult[]>([]);
  const [gpsStatusNote, setGpsStatusNote] = useState<string>('');

  const syncIpFallback = useCallback(async (reason?: string) => {
    try {
      const ipLoc = await api.getIpLocationFallback();
      const saved = await api.updateUserLocation({
        uid: currentUser.uid,
        lat: ipLoc.lat,
        lng: ipLoc.lng,
        city: ipLoc.city,
        region: ipLoc.region,
        country: ipLoc.country,
        displayAddress: ipLoc.displayAddress,
        source: 'ip'
      });
      setMyLocation(saved);
      setFocusedCoords({ lat: saved.lat, lng: saved.lng, label: saved.displayAddress });
      if (reason) setGpsStatusNote(reason);
    } catch {
      const fallback: UserLocationRecord = {
        uid: currentUser.uid,
        username: currentUser.username,
        fullName: currentUser.fullName,
        avatar: currentUser.avatar,
        lat: 28.6139,
        lng: 77.209,
        city: 'New Delhi',
        region: 'Delhi',
        country: 'India',
        displayAddress: 'New Delhi, Delhi, India',
        source: 'ip',
        updatedAt: Date.now()
      };
      setMyLocation(fallback);
      setFocusedCoords({ lat: fallback.lat, lng: fallback.lng, label: fallback.displayAddress });
      if (reason) setGpsStatusNote(reason);
    }
  }, [currentUser.avatar, currentUser.fullName, currentUser.uid, currentUser.username]);

  const detectLiveLocation = useCallback(async (userTriggered = false) => {
    setIsLocating(true);
    setGpsStatusNote('');

    if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      const gotGps = await new Promise<boolean>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            try {
              const lat = pos.coords.latitude;
              const lng = pos.coords.longitude;
              const accuracyMeters = pos.coords.accuracy;
              const rev = await api.reverseGeocodeLocation(lat, lng);
              const saved = await api.updateUserLocation({
                uid: currentUser.uid,
                lat,
                lng,
                accuracyMeters,
                city: rev.city,
                region: rev.region,
                country: rev.country,
                displayAddress: rev.displayAddress,
                source: 'gps'
              });
              setMyLocation(saved);
              setFocusedCoords({ lat: saved.lat, lng: saved.lng, label: saved.displayAddress });
              setGpsStatusNote('Exact GPS location synced with NOVA Map');
              if (userTriggered) showToast('Live GPS location updated!', 'success');
              resolve(true);
            } catch {
              resolve(false);
            }
          },
          () => resolve(false),
          { enableHighAccuracy: true, timeout: 6500, maximumAge: 30000 }
        );
      });

      if (gotGps) {
        setIsLocating(false);
        return;
      }
    }

    await syncIpFallback('Using free IP / network location (grant GPS permission in browser for pinpoint accuracy)');
    if (userTriggered) {
      showToast('Updated location via free network geolocation.', 'info');
    }
    setIsLocating(false);
  }, [currentUser.uid, showToast, syncIpFallback]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const existing = await api.getMyLocation(currentUser.uid);
        if (active && existing) {
          setMyLocation(existing);
          setFocusedCoords({ lat: existing.lat, lng: existing.lng, label: existing.displayAddress });
        }
      } catch {}
      if (active) {
        await detectLiveLocation(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [currentUser.uid, detectLiveLocation]);

  const handlePlaceSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = placeQuery.trim();
    if (!q) return;
    setSearchingPlaces(true);
    try {
      const res = await api.searchWeb(q, currentUser.uid);
      const found = res.places || [];
      setPlaces(found);
      if (found.length > 0) {
        setFocusedCoords({ lat: found[0].lat, lng: found[0].lon, label: found[0].displayName });
      } else {
        showToast('No map places matched that query. Try a city or landmark name.', 'info');
      }
    } catch (err: any) {
      showToast(err?.message || 'Could not search places right now.', 'error');
    } finally {
      setSearchingPlaces(false);
    }
  };

  const mapCoords = focusedCoords || (myLocation ? { lat: myLocation.lat, lng: myLocation.lng, label: myLocation.displayAddress } : { lat: 28.6139, lng: 77.209, label: 'New Delhi, India' });

  const osmEmbedUrl = useMemo(() => {
    const delta = 0.035;
    const minLon = (mapCoords.lng - delta).toFixed(5);
    const minLat = (mapCoords.lat - delta).toFixed(5);
    const maxLon = (mapCoords.lng + delta).toFixed(5);
    const maxLat = (mapCoords.lat + delta).toFixed(5);
    return `https://www.openstreetmap.org/export/embed.html?bbox=${minLon}%2C${minLat}%2C${maxLon}%2C${maxLat}&layer=mapnik&marker=${mapCoords.lat.toFixed(5)}%2C${mapCoords.lng.toFixed(5)}`;
  }, [mapCoords.lat, mapCoords.lng]);

  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-6 pt-3 pb-24 space-y-4">
      {/* Header Banner */}
      <div className="rounded-3xl bg-zinc-900/90 border border-zinc-800 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <i className="fa-solid fa-compass text-lg text-emerald-400"></i>
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-extrabold text-white">Live Map & Location</h2>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                Free OpenStreetMap
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              See your live pin on the interactive map and keep your location synced with NOVA Safety & Admin Monitor.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => detectLiveLocation(true)}
          disabled={isLocating}
          className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2 transition shrink-0 shadow-lg shadow-emerald-950/40"
          data-testid="refresh-live-location-btn"
        >
          {isLocating ? <i className="fa-solid fa-spinner fa-spin text-sm"></i> : <i className="fa-solid fa-location-arrow text-sm"></i>}
          {isLocating ? 'Locating...' : 'Update My GPS Pin'}
        </button>
      </div>

      {/* Place Search Bar inside Map */}
      <form onSubmit={handlePlaceSearch} className="flex gap-2">
        <div className="relative flex-1">
          <i className="fa-solid fa-magnifying-glass text-sm text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2"></i>
          <input
            type="text"
            value={placeQuery}
            onChange={(e) => setPlaceQuery(e.target.value)}
            placeholder="Search any city, address, or landmark on OpenStreetMap..."
            className="w-full bg-zinc-900 border border-zinc-800 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-500"
          />
        </div>
        <button
          type="submit"
          disabled={searchingPlaces}
          className="px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold text-white transition flex items-center gap-1.5"
        >
          {searchingPlaces ? <i className="fa-solid fa-spinner fa-spin text-xs"></i> : <i className="fa-solid fa-location-dot text-xs text-emerald-400"></i>}
          Find Place
        </button>
        {myLocation && focusedCoords && (focusedCoords.lat !== myLocation.lat || focusedCoords.lng !== myLocation.lng) && (
          <button
            type="button"
            onClick={() => setFocusedCoords({ lat: myLocation.lat, lng: myLocation.lng, label: myLocation.displayAddress })}
            className="px-3 py-2.5 rounded-xl bg-emerald-600/20 border border-emerald-500/30 text-xs font-bold text-emerald-300 hover:bg-emerald-600/30 transition"
          >
            Back to Me
          </button>
        )}
      </form>

      {/* Current User Live Location Card */}
      {myLocation && (
        <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <i className="fa-solid fa-circle-check text-sm text-emerald-400 shrink-0"></i>
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                Your Current Location ({myLocation.source === 'gps' ? 'Live GPS' : 'Network IP'})
              </span>
              {myLocation.accuracyMeters !== undefined && (
                <span className="text-[11px] text-zinc-400 bg-zinc-800 px-2 py-0.5 rounded-full">
                  ±{myLocation.accuracyMeters}m
                </span>
              )}
            </div>
            <p className="text-sm font-semibold text-white break-words" data-testid="my-live-address">
              {myLocation.displayAddress}
            </p>
            <div className="flex items-center gap-4 text-[11px] text-zinc-400 flex-wrap">
              <span className="flex items-center gap-1 font-mono">
                <i className="fa-solid fa-globe text-[11px] text-zinc-500"></i>
                {myLocation.lat.toFixed(5)}, {myLocation.lng.toFixed(5)}
              </span>
              <span className="flex items-center gap-1">
                <i className="fa-regular fa-clock text-[11px] text-zinc-500"></i>
                Synced {new Date(myLocation.updatedAt).toLocaleTimeString()}
              </span>
              <span className="flex items-center gap-1 text-zinc-500">
                <i className="fa-solid fa-shield-halved text-[11px] text-purple-400"></i>
                Visible to Master Admin
              </span>
            </div>
            {gpsStatusNote && <p className="text-[11px] text-zinc-500">{gpsStatusNote}</p>}
          </div>
          <button
            type="button"
            onClick={() => detectLiveLocation(true)}
            className="p-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white transition self-start sm:self-center"
            title="Refresh live pin"
          >
            <i className={`fa-solid fa-rotate text-sm ${isLocating ? 'fa-spin' : ''}`}></i>
          </button>
        </div>
      )}

      {/* Interactive Embedded OpenStreetMap */}
      <div className="rounded-3xl overflow-hidden border border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="px-4 py-2.5 bg-zinc-900 border-b border-zinc-800 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
            <span className="font-semibold text-zinc-200 truncate">{mapCoords.label}</span>
          </div>
          <span className="text-[11px] font-mono text-zinc-400 shrink-0">
            {mapCoords.lat.toFixed(4)}, {mapCoords.lng.toFixed(4)}
          </span>
        </div>
        <iframe
          title="NOVA Live Interactive Map"
          src={osmEmbedUrl}
          className="w-full h-[380px] sm:h-[460px] border-0 bg-zinc-900"
          loading="lazy"
          data-testid="live-osm-map-iframe"
        />
      </div>

      {/* Searched Place Chips */}
      {places.length > 0 && (
        <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800 p-4 space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">Found Places</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {places.map((p, idx) => (
              <button
                key={`${p.lat}_${p.lon}_${idx}`}
                type="button"
                onClick={() => setFocusedCoords({ lat: p.lat, lng: p.lon, label: p.displayName })}
                className="text-left p-3 rounded-xl bg-zinc-950/70 hover:bg-zinc-800/80 border border-zinc-800 transition flex items-start gap-2.5"
              >
                <i className="fa-solid fa-location-dot text-sm text-emerald-400 shrink-0 mt-0.5"></i>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate">{p.name}</p>
                  <p className="text-[11px] text-zinc-400 line-clamp-2">{p.displayName}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
