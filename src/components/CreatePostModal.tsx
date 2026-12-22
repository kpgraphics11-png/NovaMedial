import React, { useEffect, useRef, useState } from 'react';
import { Post, User, MusicTrack, MediaEditConfig, SongTimelineSegment } from '../types/index.ts';
import { api } from '../services/api.ts';
import { MusicSelectorModal } from './MusicSelectorModal.tsx';
import { MultiSongTimelineEditor } from './MultiSongTimelineEditor.tsx';
import { formatAttachedSongLabel, formatMultiSongSummary, getSongSegmentsMaxEndSec, normalizeAttachedSongPayload } from '../utils/socialLogic.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';
import { CameraCaptureModal } from './CameraCaptureModal.tsx';
import { CAPTION_EFFECTS, getCaptionEffectClass } from '../utils/mediaEffects.ts';
import { EditedMediaStage } from './EditedMediaStage.tsx';
import { MediaEditorStudio } from './MediaEditorStudio.tsx';
import { MediaFilterSelector } from './MediaFilterSelector.tsx';
import { VideoTrimmerControl } from './VideoTrimmerControl.tsx';
import { DEFAULT_MEDIA_TRANSFORM } from '../utils/mediaEditor.ts';

interface CreatePostModalProps {
  currentUser: User;
  onClose: () => void;
  onPostCreated: (post: Post) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const CreatePostModal: React.FC<CreatePostModalProps> = ({
  currentUser,
  onClose,
  onPostCreated,
  onShowToast
}) => {
  const [caption, setCaption] = useState('');
  const [location, setLocation] = useState('');
  const [stagedMedia, setStagedMedia] = useState<{ url: string; isVideo: boolean } | null>(null);
  const [stagedMediaEdit, setStagedMediaEdit] = useState<MediaEditConfig | null>(null);
  const [stagedVideoDurationHint, setStagedVideoDurationHint] = useState<number | undefined>(undefined);
  const [showMediaEditor, setShowMediaEditor] = useState(false);
  const [activeFilter, setActiveFilter] = useState('none');
  const [captionEffect, setCaptionEffect] = useState<string>('classic');
  const [showCamera, setShowCamera] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selectedSong, setSelectedSong] = useState<MusicTrack | null>(null);
  const [songSegments, setSongSegments] = useState<SongTimelineSegment[]>([]);
  const [showMusicModal, setShowMusicModal] = useState(false);

  const stagedBlobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const nextUrl = stagedMedia?.url && stagedMedia.url.startsWith('blob:') ? stagedMedia.url : null;
    if (stagedBlobUrlRef.current && stagedBlobUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(stagedBlobUrlRef.current);
    }
    stagedBlobUrlRef.current = nextUrl;
  }, [stagedMedia?.url]);

  useEffect(() => {
    return () => {
      if (stagedBlobUrlRef.current) {
        URL.revokeObjectURL(stagedBlobUrlRef.current);
        stagedBlobUrlRef.current = null;
      }
    };
  }, []);

  useBackInterceptor(true, onClose);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    const isVideo = file.type.startsWith('video') || /\.(mp4|mov|webm|m4v|mkv|avi)$/i.test(file.name);

    if (isVideo) {
      const objectUrl = URL.createObjectURL(file);
      setStagedMedia({ url: objectUrl, isVideo: true });
      setStagedVideoDurationHint(undefined);
      setStagedMediaEdit(null);
    } else {
      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          const maxDim = 1000;
          if (width > height && width > maxDim) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else if (height > maxDim) {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, width, height);
          setStagedMedia({ url: canvas.toDataURL('image/jpeg', 0.8), isVideo: false });
          setStagedMediaEdit(null);
        };
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!caption.trim() && !stagedMedia) {
      onShowToast('Please write a caption or attach a photo/video', 'error');
      return;
    }

    setLoading(true);
    try {
      const newPost = await api.createPost({
        authorId: currentUser.uid,
        content: caption.trim(),
        mediaUrl: stagedMedia ? stagedMedia.url : null,
        isVideo: stagedMedia ? stagedMedia.isVideo : false,
        filter: activeFilter,
        captionEffect,
        mediaEdit: stagedMedia ? stagedMediaEdit : null,
        location: location.trim() || undefined,
        song: selectedSong ? (normalizeAttachedSongPayload(selectedSong) as Post['song']) : null,
        songSegments: songSegments.length > 0 ? songSegments : null
      });

      onPostCreated(newPost);
      onShowToast('Post shared with music vibes! 🎵', 'success');
      onClose();
    } catch (err: any) {
      onShowToast(err.message || 'Failed to create post', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80">
      <div className="relative w-full max-w-lg bg-white dark:bg-[#111115] rounded-3xl border border-zinc-200/80 dark:border-zinc-800/80 shadow-2xl p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-zinc-100 dark:border-zinc-800/80 mb-4">
          <h3 className="font-bold text-base font-display text-gray-900 dark:text-white">
            Create New Post
          </h3>
          <button
            type="button"
            aria-label="Close create post modal"
            onClick={onClose}
            className="text-gray-400 hover:text-white cursor-pointer"
          >
            <i className="fa-solid fa-xmark text-lg"></i>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <textarea
              rows={3}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="What's on your mind? #nova #lifestyle"
              className="w-full p-3 rounded-2xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
          </div>

          {/* Live Caption Style Preview + Caption Effect Selector */}
          <div>
            <label className="block text-[11px] font-semibold uppercase text-gray-400 mb-1.5">
              Caption Effects
            </label>
            <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
              {CAPTION_EFFECTS.map((ce) => (
                <button
                  key={ce.id}
                  type="button"
                  data-testid={`post-caption-effect-${ce.id}`}
                  onClick={() => setCaptionEffect(ce.id)}
                  className={`px-3 py-1 rounded-xl text-xs font-semibold transition-colors flex-shrink-0 cursor-pointer border ${
                    captionEffect === ce.id
                      ? 'bg-purple-600 text-white border-purple-500'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700'
                  }`}
                >
                  <span className={`px-1.5 py-0.5 rounded text-[11px] border ${ce.swatchClass}`}>{ce.label}</span>
                </button>
              ))}
            </div>
            {caption.trim() && captionEffect !== 'classic' && (
              <div className="mt-2 p-2.5 rounded-xl bg-black/90 text-white text-center">
                <span className={`text-sm ${getCaptionEffectClass(captionEffect)}`}>{caption}</span>
              </div>
            )}
          </div>

          {/* Photo / Video Gallery & Camera Picker */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold uppercase text-gray-400">
                Photo / Video (Gallery or Camera)
              </label>
              <button
                type="button"
                data-testid="post-open-camera-btn"
                onClick={() => setShowCamera(true)}
                className="px-2.5 py-1 rounded-lg bg-purple-600/15 hover:bg-purple-600 hover:text-white text-purple-400 text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <i className="fa-solid fa-camera"></i>
                <span>Camera</span>
              </button>
            </div>
            <input
              type="file"
              id="post-gallery-input"
              accept="image/*,video/*"
              onChange={handleFileChange}
              className="hidden"
            />

            {!stagedMedia ? (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => document.getElementById('post-gallery-input')?.click()}
                  className="border-2 border-dashed border-purple-500/40 rounded-2xl p-5 text-center cursor-pointer hover:bg-purple-500/5 transition-all"
                >
                  <i className="fa-solid fa-photo-film text-2xl text-purple-400 mb-1.5 block"></i>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                    Gallery
                  </p>
                  <p className="text-[10px] text-gray-400 mt-0.5">
                    Photo / Video
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCamera(true)}
                  className="border-2 border-dashed border-indigo-500/40 rounded-2xl p-5 text-center cursor-pointer hover:bg-indigo-500/5 transition-all"
                >
                  <i className="fa-solid fa-camera text-2xl text-indigo-400 mb-1.5 block"></i>
                  <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                    Take Photo / Video
                  </p>
                  <p className="text-[10px] text-gray-400 mt-0.5">
                    Click &amp; Record in App
                  </p>
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative rounded-2xl overflow-hidden bg-black max-h-64 flex items-center justify-center">
                  <EditedMediaStage
                    mediaEdit={stagedMediaEdit}
                    filter={activeFilter}
                    src={stagedMedia.url}
                    isVideo={stagedMedia.isVideo}
                    alt="Preview"
                    controls={true}
                    onVideoDurationDetected={(dur) => {
                      if (dur > 0) setStagedVideoDurationHint(dur);
                    }}
                    className="w-full max-h-64"
                    stageClassName="max-h-64"
                  />
                  <button
                    type="button"
                    aria-label="Remove staged media"
                    onClick={() => {
                      setStagedMedia(null);
                      setStagedMediaEdit(null);
                      setStagedVideoDurationHint(undefined);
                    }}
                    className="absolute top-2 right-2 z-20 w-7 h-7 rounded-full bg-red-600 text-white flex items-center justify-center text-xs shadow-md cursor-pointer"
                  >
                    <i className="fa-solid fa-xmark"></i>
                  </button>
                </div>
                {stagedMedia.isVideo && (
                  <VideoTrimmerControl
                    src={stagedMedia.url}
                    initialDurationHintSec={stagedVideoDurationHint}
                    trim={stagedMediaEdit?.videoTrim || null}
                    maxTrimSec={60}
                    accentColor="purple"
                    testIdPrefix="post-video"
                    onChange={(trim, detectedTotal) => {
                      setStagedVideoDurationHint(detectedTotal);
                      setStagedMediaEdit((prev) => ({
                        transform: prev?.transform || { ...DEFAULT_MEDIA_TRANSFORM },
                        overlays: prev?.overlays || [],
                        videoTrim: trim,
                      }));
                    }}
                  />
                )}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    data-testid="post-open-media-editor-btn"
                    onClick={() => setShowMediaEditor(true)}
                    className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:opacity-95 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                  >
                    <i className="fa-solid fa-sliders"></i>
                    <span>Edit · Effects · Crop · Tilt · Hide Portion</span>
                  </button>
                  {stagedMediaEdit && (
                    <button
                      type="button"
                      onClick={() => setStagedMediaEdit(null)}
                      className="px-3 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 text-xs font-semibold cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Photo / Video Filter Selection UI (Grayscale, Sepia, Vibrant, etc.) */}
          <MediaFilterSelector
            selectedFilter={activeFilter}
            onSelectFilter={setActiveFilter}
            mediaUrl={stagedMedia?.url}
            isVideo={Boolean(stagedMedia?.isVideo)}
            testIdPrefix="post"
            accentColor="purple"
          />

          {/* Indian & Regional Music Selector + Multi-Song Timeline */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold uppercase text-gray-400 flex items-center justify-between">
              <span>Background Music (Single or Multi-Song Mix)</span>
              {(selectedSong || songSegments.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSong(null);
                    setSongSegments([]);
                  }}
                  className="text-red-400 hover:text-red-300 text-[10px] lowercase font-bold cursor-pointer"
                >
                  Remove Music
                </button>
              )}
            </label>

            {songSegments.length === 0 && (
              selectedSong ? (
                <div className="p-3 rounded-2xl bg-gradient-to-r from-purple-900/40 to-indigo-900/40 border border-purple-500/40 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-11 h-11 rounded-xl overflow-hidden bg-gradient-to-br from-purple-600 to-pink-600 flex items-center justify-center text-white flex-shrink-0 shadow-sm ring-1 ring-white/20">
                      {selectedSong.coverUrl || selectedSong.cover ? (
                        <img
                          src={selectedSong.coverUrl || selectedSong.cover}
                          alt={selectedSong.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <i className="fa-solid fa-music"></i>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">
                        {selectedSong.title}
                      </p>
                      <p className="text-[11px] text-purple-300 truncate">
                        {selectedSong.artist} • {formatAttachedSongLabel(selectedSong)}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowMusicModal(true)}
                    className="px-2.5 py-1 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-semibold flex-shrink-0 cursor-pointer"
                  >
                    Change / Trim
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowMusicModal(true)}
                  className="w-full py-2.5 px-4 rounded-2xl border border-dashed border-purple-500/40 hover:border-purple-500 bg-purple-500/5 hover:bg-purple-500/10 text-purple-400 text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <i className="fa-solid fa-music"></i>
                  <span>Choose Song &amp; Select Part</span>
                </button>
              )
            )}

            <MultiSongTimelineEditor
              segments={songSegments}
              singleSong={selectedSong}
              timelineDurationSec={
                stagedMedia?.isVideo && stagedMediaEdit?.videoTrim
                  ? Math.max(5, Math.round(stagedMediaEdit.videoTrim.endSec - stagedMediaEdit.videoTrim.startSec))
                  : Math.max(
                      15,
                      Math.min(
                        60,
                        getSongSegmentsMaxEndSec(songSegments) ||
                          (stagedVideoDurationHint ? Math.round(stagedVideoDurationHint) : 30)
                      )
                    )
              }
              maxTimelineSec={60}
              accentColor="purple"
              testIdPrefix="post-multi-song"
              onChangeSegments={setSongSegments}
              onChangeSingleSong={setSelectedSong}
              onOpenSingleSongModal={() => setShowMusicModal(true)}
            />
            {songSegments.length > 0 && (
              <p className="text-[10px] text-purple-400 font-semibold">
                {formatMultiSongSummary(songSegments)}
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-gray-400 mb-1">
              Location Tag (Optional)
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g. Mumbai, Delhi, London"
              className="w-full px-4 py-2 text-sm rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-semibold text-sm shadow-lg shadow-purple-500/25 hover:opacity-95 transition-opacity disabled:opacity-60"
          >
            {loading ? 'Sharing Post...' : 'Share Post'}
          </button>
        </form>
      </div>

      {showMusicModal && (
        <MusicSelectorModal
          isOpen={showMusicModal}
          currentSong={selectedSong}
          initialDuration={selectedSong?.duration}
          initialIsFullSong={selectedSong?.isFullSong}
          onClose={() => setShowMusicModal(false)}
          onSelectMusic={(track) => {
            if (!track) {
              setSelectedSong(null);
              setShowMusicModal(false);
              return;
            }
            setSelectedSong(normalizeAttachedSongPayload(track) as any);
            setShowMusicModal(false);
            onShowToast(
              `Selected "${track.title}" (${formatAttachedSongLabel(track)})`,
              'success'
            );
          }}
        />
      )}
      {showCamera && (
        <CameraCaptureModal
          isOpen={showCamera}
          mode="both"
          initialFilter={activeFilter}
          title="Capture Post Media"
          onClose={() => setShowCamera(false)}
          onCapture={(res) => {
            setStagedMedia({ url: res.mediaUrl, isVideo: res.isVideo });
            setStagedVideoDurationHint(res.durationSec);
            setStagedMediaEdit(null);
            setActiveFilter(res.filter);
            setShowCamera(false);
          }}
        />
      )}
      {showMediaEditor && stagedMedia && (
        <MediaEditorStudio
          isOpen={showMediaEditor}
          mediaUrl={stagedMedia.url}
          isVideo={stagedMedia.isVideo}
          initialEdit={stagedMediaEdit}
          initialFilter={activeFilter}
          title="Edit Post Photo / Video"
          onClose={() => setShowMediaEditor(false)}
          onSave={({ mediaEdit, filter }) => {
            setStagedMediaEdit((prev) =>
              prev?.videoTrim
                ? {
                    transform: mediaEdit?.transform || { ...DEFAULT_MEDIA_TRANSFORM },
                    overlays: mediaEdit?.overlays || [],
                    videoTrim: prev.videoTrim,
                  }
                : mediaEdit
            );
            setActiveFilter(filter);
            setShowMediaEditor(false);
          }}
        />
      )}
    </div>
  );
};
