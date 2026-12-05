import { useState, useEffect, useRef } from 'react';
import { Calendar, Clock, MapPin } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Announcement, Event, Media } from '@/types';

export function Display() {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [media, setMedia] = useState<Media[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  // simple throttle using ref to avoid over-fetching
  const lastReloadRef = useRef(0);
  const reloadAllRef = useRef<null | ((reason?: string) => Promise<void>)>(null);
  if (!reloadAllRef.current) {
    reloadAllRef.current = async (reason?: string) => {
      const now = Date.now();
      if (now - lastReloadRef.current < 1500) {
        return; // throttle
      }
      lastReloadRef.current = now;
      try {
        console.debug('[Display] reloadAll triggered', reason || '');
        await Promise.all([loadAnnouncements(), loadEvents(), loadMedia()]);
      } catch {
        // errors are logged inside loaders
      }
    };
  }

  useEffect(() => {
    loadAnnouncements();
    loadEvents();
    loadMedia();
    
    // Set up real-time subscriptions for announcements
    const announcementsSubscription = supabase
      .channel('announcements')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'announcements',
        },
        () => {
          loadAnnouncements();
        }
      )
      .subscribe();

    // Set up real-time subscriptions for events
    const eventsSubscription = supabase
      .channel('events')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'events',
        },
        () => {
          loadEvents();
        }
      )
      .subscribe();

    // Set up real-time subscriptions for media
    const mediaSubscription = supabase
      .channel('media')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'media',
        },
        () => {
          loadMedia();
        }
      )
      .subscribe();

    return () => {
      announcementsSubscription.unsubscribe();
      eventsSubscription.unsubscribe();
      mediaSubscription.unsubscribe();
    };
  }, []);

  // Listen for remote reload requests from the Admin via Supabase Realtime Broadcast
  useEffect(() => {
    const controlChannel = supabase
      .channel('display-control')
      .on('broadcast', { event: 'reload' }, (payload) => {
        type ControlPayload = { hard?: boolean; reason?: string };
        const raw = (payload && typeof payload === 'object' && 'payload' in payload)
          ? (payload as { payload?: unknown }).payload
          : undefined;
        const msg: ControlPayload | undefined = (raw && typeof raw === 'object')
          ? (raw as ControlPayload)
          : undefined;
        const hard = msg?.hard;
        const reason = msg?.reason;
        if (hard) {
          // Hard reload if explicitly requested
          window.location.reload();
        } else {
          // Soft reload: refetch data without page refresh
          reloadAllRef.current?.(reason || 'remote-broadcast');
        }
      })
      .subscribe((status) => {
        console.debug('[Display] control channel status:', status);
      });

    return () => {
      try {
        controlChannel.unsubscribe();
      } catch {
        // ignore
      }
    };
  }, []);

  // BroadcastChannel fallback: listen for changes from admin UI in other tabs
  useEffect(() => {
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel('tv-updates');
      console.debug('[Display] BroadcastChannel listener attached');
      bc.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || !msg.channel) return;

        console.debug('[Display] Received bc message:', msg);
        if (msg.channel === 'announcements') {
          console.debug('[Display] Reloading announcements via bc');
          loadAnnouncements();
        } else if (msg.channel === 'events') {
          console.debug('[Display] Reloading events via bc');
          loadEvents();
        } else if (msg.channel === 'media') {
          console.debug('[Display] Reloading media via bc');
          loadMedia();
        }
      };
    } catch {
      // BroadcastChannel not available; ignore
    }

    return () => {
      try {
        bc?.close();
      } catch {
        // ignore
      }
    };
  }, []);

  // Network resilience: poll periodically and refetch on focus/visibility/online
  useEffect(() => {
    // Polling every 20s as a watchdog for cross-device updates
  const interval = setInterval(() => reloadAllRef.current?.('poll'), 20000);

  const onFocus = () => reloadAllRef.current?.('window-focus');
    const onVisible = () => {
  if (document.visibilityState === 'visible') reloadAllRef.current?.('visibility');
    };
  const onOnline = () => reloadAllRef.current?.('online');

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  useEffect(() => {
    const activeAnnouncements = announcements.filter(a => a.is_active);
    const activeEvents = events.filter(e => e.is_active);
    const activeMedia = media.filter(m => m.is_active);
    
    const totalItems = activeAnnouncements.length + activeEvents.length + activeMedia.length;
    
    if (totalItems === 0) {
      return;
    }

    // Auto-advance slideshow every 12 seconds
    const timer = setInterval(() => {
      setCurrentIndex((prev) => (prev + 1) % totalItems);
    }, 12000);

    return () => clearInterval(timer);
  }, [announcements, events, media]);

  const loadAnnouncements = async () => {
    try {
      const { data, error } = await supabase
        .from('announcements')
        .select('*')
        .eq('is_active', true)
        .order('created_at', { ascending: false });

      if (error) throw error;
      
      setAnnouncements(data || []);
    } catch (error) {
      console.error('Error loading announcements:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadEvents = async () => {
    try {
      const { data, error } = await supabase
        .from('events')
        .select('*')
        .eq('is_active', true)
        .order('start_date', { ascending: true });

      if (error) throw error;
      
      setEvents(data || []);
    } catch (error) {
      console.error('Error loading events:', error);
    }
  };

  const loadMedia = async () => {
    try {
      const { data, error } = await supabase
        .from('media')
        .select('*')
        .eq('is_active', true)
        .order('created_at', { ascending: false });

      if (error) throw error;
      
      setMedia(data || []);
    } catch (error) {
      console.error('Error loading media:', error);
    }
  };

  const activeAnnouncements = announcements.filter(a => a.is_active);
  const activeEvents = events.filter(e => e.is_active);
  const activeMedia = media.filter(m => m.is_active);
  
  // Combine announcements, events, and media into a single array for slideshow
  const allItems: (Announcement & { type: 'announcement' } | Event & { type: 'event' } | Media & { type: 'media' })[] = [
    ...activeAnnouncements.map(item => ({ ...item, type: 'announcement' as const })),
    ...activeEvents.map(item => ({ ...item, type: 'event' as const })),
    ...activeMedia.map(item => ({ ...item, type: 'media' as const }))
  ];
  
  const safeIndex = allItems.length > 0 ? currentIndex % allItems.length : 0;
  const currentItem = allItems[safeIndex];

  if (loading) {
    return (
      <div className="h-screen w-screen bg-neutral-950 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-14 w-14 border-t-4 border-white mx-auto mb-4"></div>
          <p className="text-neutral-200 text-xl font-medium">Loading content...</p>
        </div>
      </div>
    );
  }

  if (allItems.length === 0) {
    return (
      <div className="h-screen w-screen bg-neutral-950 flex items-center justify-center text-center px-8">
        <div>
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold text-white mb-4 tracking-tight">
            Smart Corridor Display
          </h1>
          <p className="text-xl sm:text-2xl text-neutral-400">
            No active content to display
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-screen w-screen bg-neutral-950 text-white overflow-hidden select-none">
      {currentItem.type === 'announcement' ? (
        currentItem.image_url ? (
          <div className="relative h-full w-full flex flex-col lg:flex-row">
            {/* Ambient blurred background */}
            <img
              src={currentItem.image_url}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full object-cover blur-3xl scale-110 opacity-30"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-black/50 via-black/40 to-black/70" />

            {/* Uncropped media frame (works for portrait, square, landscape, ultrawide) */}
            <div className="relative z-10 flex-1 min-h-0 min-w-0 flex items-center justify-center p-4 sm:p-6 lg:p-10">
              <img
                key={currentItem.id}
                src={currentItem.image_url}
                alt={currentItem.title}
                className="max-w-full max-h-full w-auto h-auto object-contain rounded-2xl shadow-2xl ring-1 ring-white/10"
              />
            </div>

            {/* Details panel */}
            <div className="relative z-10 lg:w-[42%] xl:w-[40%] shrink-0 flex flex-col justify-center p-6 sm:p-8 lg:p-12 pb-16 lg:pb-12 bg-black/55 backdrop-blur-xl border-t lg:border-t-0 lg:border-l border-white/10">
              <div className="mb-4">
                <span className="inline-block bg-blue-600/90 text-white px-3.5 py-1 rounded-full text-xs sm:text-sm font-semibold tracking-wider uppercase">
                  Announcement
                </span>
              </div>
              <h1 className="text-2xl sm:text-4xl lg:text-5xl font-bold mb-4 leading-tight tracking-tight">
                {currentItem.title}
              </h1>
              <p className="text-base sm:text-xl lg:text-2xl text-neutral-200 leading-relaxed line-clamp-6">
                {currentItem.body}
              </p>
            </div>
          </div>
        ) : (
          <div className="relative h-full w-full flex items-center justify-center px-6 sm:px-12 lg:px-20 pb-14 bg-gradient-to-br from-neutral-950 via-slate-900 to-neutral-950">
            <div className="text-center max-w-5xl">
              <div className="flex items-center justify-center mb-6 sm:mb-8">
                <span className="bg-blue-600/90 text-white px-4 py-1.5 rounded-full text-sm sm:text-base font-semibold tracking-wider uppercase">
                  Announcement
                </span>
              </div>
              <h1 className="text-3xl sm:text-5xl lg:text-7xl font-bold mb-6 lg:mb-10 leading-tight tracking-tight">
                {currentItem.title}
              </h1>
              <p className="text-lg sm:text-2xl lg:text-4xl text-neutral-300 leading-relaxed font-light">
                {currentItem.body}
              </p>
            </div>
          </div>
        )
      ) : currentItem.type === 'event' ? (
        currentItem.image_url ? (
          <div className="relative h-full w-full flex flex-col lg:flex-row">
            {/* Ambient blurred background */}
            <img
              src={currentItem.image_url}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full object-cover blur-3xl scale-110 opacity-30"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-black/50 via-black/40 to-black/70" />

            {/* Uncropped media frame */}
            <div className="relative z-10 flex-1 min-h-0 min-w-0 flex items-center justify-center p-4 sm:p-6 lg:p-10">
              <img
                key={currentItem.id}
                src={currentItem.image_url}
                alt={currentItem.title}
                className="max-w-full max-h-full w-auto h-auto object-contain rounded-2xl shadow-2xl ring-1 ring-white/10"
              />
            </div>

            {/* Event details panel */}
            <div className="relative z-10 lg:w-[42%] xl:w-[40%] shrink-0 flex flex-col justify-center p-6 sm:p-8 lg:p-12 pb-16 lg:pb-12 bg-black/55 backdrop-blur-xl border-t lg:border-t-0 lg:border-l border-white/10">
              <div className="mb-4">
                <span className="inline-block bg-emerald-600/90 text-white px-3.5 py-1 rounded-full text-xs sm:text-sm font-semibold tracking-wider uppercase">
                  Event
                </span>
              </div>
              <h1 className="text-2xl sm:text-4xl lg:text-5xl font-bold mb-3 sm:mb-4 leading-tight tracking-tight">
                {currentItem.title}
              </h1>
              <p className="text-base sm:text-lg lg:text-xl text-neutral-200 leading-relaxed mb-6 line-clamp-4">
                {currentItem.description}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-3 text-neutral-200">
                <div className="flex items-center gap-3 bg-white/5 rounded-xl px-4 py-2.5 border border-white/10">
                  <Calendar className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs uppercase tracking-wider text-neutral-400">Date</div>
                    <div className="text-sm sm:text-base font-medium truncate">
                      {new Date(currentItem.start_date).toLocaleDateString()}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 bg-white/5 rounded-xl px-4 py-2.5 border border-white/10">
                  <Clock className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs uppercase tracking-wider text-neutral-400">Time</div>
                    <div className="text-sm sm:text-base font-medium truncate">
                      {new Date(currentItem.start_date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      {currentItem.end_date &&
                        ` - ${new Date(currentItem.end_date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                    </div>
                  </div>
                </div>

                {currentItem.location && (
                  <div className="flex items-center gap-3 bg-white/5 rounded-xl px-4 py-2.5 border border-white/10">
                    <MapPin className="w-5 h-5 text-emerald-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs uppercase tracking-wider text-neutral-400">Location</div>
                      <div className="text-sm sm:text-base font-medium truncate">{currentItem.location}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="relative h-full w-full flex items-center justify-center px-6 sm:px-12 lg:px-20 pb-14 bg-gradient-to-br from-neutral-950 via-emerald-950/30 to-neutral-950">
            <div className="text-center max-w-5xl w-full">
              <div className="flex items-center justify-center mb-6 sm:mb-8">
                <span className="bg-emerald-600/90 text-white px-4 py-1.5 rounded-full text-sm sm:text-base font-semibold tracking-wider uppercase">
                  Event
                </span>
              </div>
              <h1 className="text-3xl sm:text-5xl lg:text-7xl font-bold mb-6 lg:mb-8 leading-tight tracking-tight">
                {currentItem.title}
              </h1>
              <p className="text-lg sm:text-2xl lg:text-3xl text-neutral-300 leading-relaxed font-light mb-8 lg:mb-12">
                {currentItem.description}
              </p>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6 max-w-4xl mx-auto">
                <div className="bg-white/5 backdrop-blur-sm border border-white/10 rounded-2xl p-5 sm:p-6">
                  <Calendar className="w-8 h-8 text-emerald-400 mx-auto mb-3" />
                  <div className="text-xs uppercase tracking-wider text-neutral-400 mb-1">Date</div>
                  <div className="text-lg sm:text-xl font-medium">
                    {new Date(currentItem.start_date).toLocaleDateString()}
                  </div>
                </div>

                <div className="bg-white/5 backdrop-blur-sm border border-white/10 rounded-2xl p-5 sm:p-6">
                  <Clock className="w-8 h-8 text-emerald-400 mx-auto mb-3" />
                  <div className="text-xs uppercase tracking-wider text-neutral-400 mb-1">Time</div>
                  <div className="text-lg sm:text-xl font-medium">
                    {new Date(currentItem.start_date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {currentItem.end_date &&
                      ` - ${new Date(currentItem.end_date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                  </div>
                </div>

                {currentItem.location && (
                  <div className="bg-white/5 backdrop-blur-sm border border-white/10 rounded-2xl p-5 sm:p-6">
                    <MapPin className="w-8 h-8 text-emerald-400 mx-auto mb-3" />
                    <div className="text-xs uppercase tracking-wider text-neutral-400 mb-1">Location</div>
                    <div className="text-lg sm:text-xl font-medium">{currentItem.location}</div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )
      ) : currentItem.file_type === 'image' ? (
        // Image media: ambient blurred fill + uncropped object-contain foreground
        <div className="relative h-full w-full flex items-center justify-center bg-black overflow-hidden">
          <img
            src={currentItem.file_url}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full object-cover blur-3xl scale-110 opacity-35"
          />
          <div className="pointer-events-none absolute inset-0 bg-black/35" />
          <img
            key={currentItem.id}
            src={currentItem.file_url}
            alt={currentItem.title}
            className="relative z-10 max-w-full max-h-full w-full h-full object-contain"
          />
        </div>
      ) : (
        // Video media: uncropped object-contain for any aspect ratio (16:9, 9:16, 4:3, 1:1)
        <div className="relative h-full w-full flex items-center justify-center bg-black overflow-hidden">
          <video
            key={currentItem.id}
            src={currentItem.file_url}
            className="max-w-full max-h-full w-full h-full object-contain"
            autoPlay
            muted
            loop
            playsInline
          />
        </div>
      )}

      {/* Slideshow indicators */}
      {allItems.length > 1 && (
        <div className="z-20 absolute bottom-5 left-1/2 -translate-x-1/2 flex items-center gap-2.5 px-3.5 py-2 rounded-full bg-black/40 backdrop-blur-md border border-white/10">
          {allItems.map((_, index) => (
            <div
              key={index}
              className={`h-2.5 rounded-full transition-all duration-300 ${
                index === safeIndex
                  ? 'w-6 bg-white'
                  : 'w-2.5 bg-white/40'
              }`}
            />
          ))}
        </div>
      )}

      {/* Auto-advance progress bar */}
      <div className="z-20 absolute bottom-0 left-0 w-full h-1 bg-white/15">
        <div
          className="h-full bg-white transition-all duration-300 ease-linear"
          style={{
            width: `${((safeIndex + 1) / allItems.length) * 100}%`
          }}
        />
      </div>
    </div>
  );
}