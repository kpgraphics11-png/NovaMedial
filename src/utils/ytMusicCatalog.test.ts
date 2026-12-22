import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArtistAvatarFallbackUri,
  buildNovaRefUrl,
  formatCompactViews,
  formatVideoLengthText,
  isAllowedAudioStreamHost,
  isAllowedExternalEmbedUrl,
  isEmbedOnlyVideoId,
  isLikelyHollywoodTrack,
  isSingleMusicTrack,
  parseArchiveMovies,
  parseDailymotionVideos,
  parseDurationTextToSeconds,
  parseNovaRefId,
  parseYtMusicSearchResults,
  sanitizeDisplaySongTitle,
  stripProviderMentions,
  upscaleYtMusicThumb
} from './ytMusicCatalog';

test('parseDurationTextToSeconds handles mm:ss and hh:mm:ss cleanly', () => {
  assert.equal(parseDurationTextToSeconds('4:29'), 269);
  assert.equal(parseDurationTextToSeconds('0:45'), 45);
  assert.equal(parseDurationTextToSeconds('1:02:03'), 3723);
  assert.equal(parseDurationTextToSeconds('Song'), 0);
  assert.equal(parseDurationTextToSeconds(''), 0);
});

test('formatVideoLengthText and formatCompactViews format readable strings', () => {
  assert.equal(formatVideoLengthText(269), '4:29');
  assert.equal(formatVideoLengthText(3723), '1:02:03');
  assert.equal(formatCompactViews(1500000), '1.5M views');
  assert.equal(formatCompactViews(4200), '4.2K views');
  assert.equal(formatCompactViews(0), 'Featured');
});

test('upscaleYtMusicThumb upgrades small square thumbnails safely', () => {
  assert.equal(
    upscaleYtMusicThumb('https://lh3.googleusercontent.com/abc=w120-h120-l90-rj'),
    'https://lh3.googleusercontent.com/abc=w544-h544-l90-rj'
  );
  assert.ok(upscaleYtMusicThumb('').startsWith('data:'));
});

test('buildNovaRefUrl and parseNovaRefId validate 11-char neutral refs', () => {
  const ref = buildNovaRefUrl('NJAv_7lHUIU');
  assert.equal(ref, 'nova-ref://NJAv_7lHUIU');
  assert.equal(parseNovaRefId(ref), 'NJAv_7lHUIU');
  assert.equal(parseNovaRefId('nova-ref://bad'), null);
  assert.equal(parseNovaRefId('https://example.com/song.mp3'), null);
});

test('isAllowedAudioStreamHost permits soundcloud.cloud and rejects unsafe hosts', () => {
  assert.equal(isAllowedAudioStreamHost('playback.media-streaming.soundcloud.cloud'), true);
  assert.equal(isAllowedAudioStreamHost('validator.abc.r2.cloudflarestorage.com'), true);
  assert.equal(isAllowedAudioStreamHost('aac.saavncdn.com'), true);
  assert.equal(isAllowedAudioStreamHost('api.audius.co'), true);
  assert.equal(isAllowedAudioStreamHost('localhost'), false);
  assert.equal(isAllowedAudioStreamHost('169.254.169.254'), false);
  assert.equal(isAllowedAudioStreamHost('evil-saavncdn.com'), false);
});

test('isLikelyHollywoodTrack rejects Bollywood/Hindi contamination', () => {
  assert.equal(
    isLikelyHollywoodTrack({ title: 'Tu Mil Jaaye (From "KING")', artist: 'Arijit Singh', genre: 'hollywood' }),
    false
  );
  assert.equal(
    isLikelyHollywoodTrack({ title: 'Kesariya (From "Brahmastra")', artist: 'Pritam, Arijit Singh', genre: 'bollywood' }),
    false
  );
  assert.equal(
    isLikelyHollywoodTrack({ title: 'Blinding Lights', artist: 'The Weeknd', genre: 'hollywood' }),
    true
  );
  assert.equal(
    isLikelyHollywoodTrack({ title: 'Cruel Summer', artist: 'Taylor Swift', genre: 'english' }),
    true
  );
});

test('parseYtMusicSearchResults returns neutral nm_ IDs and filters karaoke spam', () => {
  const sample = {
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              playlistItemData: { videoId: 'J7p4bzqLvCw' },
                              flexColumns: [
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Blinding Lights' }] } } },
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: {
                                      runs: [
                                        { text: 'Song' },
                                        { text: ' • ' },
                                        {
                                          text: 'The Weeknd',
                                          navigationEndpoint: { browseEndpoint: { browseId: 'UC123' } }
                                        },
                                        { text: ' • ' },
                                        { text: '3:22' }
                                      ]
                                    }
                                  }
                                }
                              ],
                              thumbnail: {
                                musicThumbnailRenderer: {
                                  thumbnail: {
                                    thumbnails: [{ url: 'https://lh3.googleusercontent.com/cover=w120-h120-l90-rj' }]
                                  }
                                }
                              }
                            }
                          },
                          {
                            musicResponsiveListItemRenderer: {
                              playlistItemData: { videoId: 'AAAAAAAAABB' },
                              flexColumns: [
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Blinding Lights (Karaoke Version)' }] } } },
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: 'Sing King Karaoke' }, { text: ' • ' }, { text: '3:22' }] }
                                  }
                                }
                              ]
                            }
                          }
                        ]
                      }
                    }
                  ]
                }
              }
            }
          }
        ]
      }
    }
  };

  const results = parseYtMusicSearchResults(sample, 10, 'hollywood');
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 'nm_J7p4bzqLvCw');
  assert.equal(results[0].url, 'nova-ref://J7p4bzqLvCw');
  assert.equal(results[0].title, 'Blinding Lights');
  assert.equal(results[0].artist, 'The Weeknd');
  assert.equal(results[0].duration, 202);
  assert.ok(results[0].cover.includes('w544-h544'));
});

test('parseDailymotionVideos creates white-labeled dm_ items with validated embedUrl', () => {
  const sample = {
    list: [
      {
        id: 'x9abc12',
        title: 'Official Movie Trailer 2026 - YouTube Mirror',
        duration: 145,
        thumbnail_480_url: 'https://s2.dmcdn.net/v/abc/x480',
        'owner.screenname': 'Studio Trailer Hub',
        views_total: 2450000
      },
      {
        id: 'bad',
        title: 'Too short id',
        duration: 120,
        thumbnail_480_url: 'https://s2.dmcdn.net/v/abc/x480'
      }
    ]
  };
  const items = parseDailymotionVideos(sample, 5);
  assert.equal(items.length, 1);
  assert.equal(items[0].videoId, 'dm_x9abc12');
  assert.equal(isEmbedOnlyVideoId(items[0].videoId), true);
  assert.equal(isAllowedExternalEmbedUrl(items[0].embedUrl || ''), true);
  assert.ok(items[0].embedUrl?.includes('ui-logo=0'));
  assert.equal(/youtube/i.test(items[0].title), false);
});

test('stripProviderMentions removes external platform branding cleanly', () => {
  assert.equal(stripProviderMentions('Official Song | YouTube Music'), 'Official Song |');
  assert.equal(stripProviderMentions('SoundCloud JioSaavn Mix'), 'Mix');
});

test('parseArchiveMovies produces safe ia_ movie items and filters adult titles', () => {
  const sample = {
    response: {
      docs: [
        { identifier: 'sex_madness', title: 'Sex Madness', downloads: 5000000 },
        {
          identifier: 'charlie_chaplin_film_fest',
          title: 'Charlie Chaplin Festival',
          creator: 'Charlie Chaplin',
          downloads: 1521441,
          year: '1938'
        },
        {
          identifier: 'NightOfTheLivingDead1968',
          title: 'Night of the Living Dead',
          creator: 'George Romero',
          downloads: 900000
        }
      ]
    }
  };
  const items = parseArchiveMovies(sample, 5);
  assert.equal(items.length, 2);
  assert.equal(items[0].videoId, 'ia_charlie_chaplin_film_fest');
  assert.equal(isEmbedOnlyVideoId(items[0].videoId), true);
  assert.equal(isAllowedExternalEmbedUrl(items[0].embedUrl || ''), true);
  assert.equal(items[0].title, 'Charlie Chaplin Festival (1938)');
  assert.equal(items[0].lengthText, 'Movie');
});

test('sanitizeDisplaySongTitle cleans spam pipe suffixes and preserves song names', () => {
  assert.equal(
    sanitizeDisplaySongTitle('Full Song: KHAIRIYAT (BONUS TRACK) | CHHICHHORE | Sushant, Shraddha | Pritam'),
    'KHAIRIYAT (BONUS TRACK) · CHHICHHORE'
  );
  assert.equal(
    sanitizeDisplaySongTitle('Teri Mohabbat Mein | New Song 2026 | New Hindi Song | Hindi Love Song | Official Video | Song New'),
    'Teri Mohabbat Mein'
  );
  assert.equal(
    sanitizeDisplaySongTitle('The Weeknd - Save Your Tears (Official Music Video)'),
    'The Weeknd - Save Your Tears'
  );
});

test('isSingleMusicTrack rejects multi-hour compilation mixes and accepts genuine singles', () => {
  assert.equal(
    isSingleMusicTrack({ title: 'Top 20 Pop Songs 2025 Bruno Mars, Dua Lipa', artist: 'Slow Acoustic', duration: 7399 }),
    false
  );
  assert.equal(
    isSingleMusicTrack({ title: 'Spotify Playlist 2027 Best Pop Songs', artist: 'Mixes', duration: 240 }),
    false
  );
  assert.equal(
    isSingleMusicTrack({ title: 'Blinding Lights', artist: 'The Weeknd', duration: 202 }),
    true
  );
  assert.ok(buildArtistAvatarFallbackUri('Shreya Ghoshal').startsWith('data:image/svg+xml'));
});
