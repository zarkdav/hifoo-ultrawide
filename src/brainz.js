const brainzCache = new Map();
let brainzPending = 0;
let brainzPendingKey = null;
let brainzLastRequest = 0;

function brainzJSON(method, url, body, done) {
    wikiRequest(url, (response,status) => {
        let data = null;
        try { if (response) data = JSON.parse(response.responseText); }
        catch (error) {}
        done(data,status);
    }, method, body);
}

function brainzNormalize(text) {
    return text.normalize('NFKC').trim().toLowerCase();
}

function brainzSections(handle) {
    const tag = value(handle, '[%musicbrainz_trackid%]');
    const id = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(tag) ? tag.toLowerCase() : '';
    const artist = value(handle, '[%artist%]');
    const title = value(handle, '[%title%]');
    const album = value(handle, '[%album%]');
    const lengthMs = Math.round(handle.Length*1000);
    if (!id && (!artist || !title)) return [];
    const key = id || JSON.stringify([artist, title, album, lengthMs]);
    let record = brainzCache.get(key);
    if (!record) {
        record = {music: [[tr('Status'), tr('Loading records...')]], listen: []};
        brainzCache.set(key, record);
        if (brainzPendingKey !== null) brainzCache.delete(brainzPendingKey);
        clearTimeout(brainzPending);
        brainzPendingKey = key;
        brainzPending = setTimeout(() => {
            brainzPendingKey = null;
            if (rightTab !== TRACK_INFO) {
                brainzCache.delete(key);
                return;
            }
            const finish = (slot, rows, message) => {
                record[slot] = rows.length ? rows : [[tr('Status'), tr(message || 'No online data available')]];
                trackInfoLayout = null;
                window.Repaint();
            };
            const queryTerm = s => '"' + s.replace(/[\\"]/g, '\\$&') + '"';
            const url = id ? 'https://musicbrainz.org/ws/2/recording/' + id + '?fmt=json&inc=artist-credits+isrcs'
                : 'https://musicbrainz.org/ws/2/recording?fmt=json&limit=25&query=' +
                    encodeURIComponent('recording:' + queryTerm(title) + ' AND artist:' + queryTerm(artist));
            brainzLastRequest = Date.now();
            brainzJSON('GET', url, null, (result,status) => {
                let matches = !id && result ? (result.recordings || []).filter(item =>
                    brainzNormalize(item.title || '') === brainzNormalize(title) &&
                    brainzNormalize((item['artist-credit'] || []).map(a => a.name + (a.joinphrase || '')).join('')) === brainzNormalize(artist)) : [];
                if (matches.length > 1 && album) {
                    const onAlbum = matches.filter(item => (item.releases || []).some(release =>
                        brainzNormalize(release.title || '') === brainzNormalize(album)));
                    if (onAlbum.length) matches = onAlbum;
                }
                if (matches.length > 1 && lengthMs > 0) {
                    const close = matches.filter(item => Math.abs(item.length - lengthMs) <= 2000);
                    if (close.length) matches = close;
                }
                const item = id ? result : matches.length === 1 ? matches[0] : null;
                const recId = id || (item && item.id);
                const message = status===12007 ? 'MusicBrainz address could not be resolved' :
                    !result && status!==404 ? 'MusicBrainz request failed' :
                    matches.length>1 ? 'Multiple matching recordings' : 'No matching recording';
                finish('music', item ? [
                    [tr('Recording'), item.title],
                    [tr('First release'), item['first-release-date']],
                    ['ISRC', (item.isrcs || []).join(', ')],
                    [tr('Disambiguation'), item.disambiguation],
                    ['MBID', item.id, 'recording']
                ].filter(([,v]) => v) : [], message);
                if (!recId) return;
                record.listen = [[tr('Status'), tr('Loading records...')]];
                brainzJSON('POST', 'https://api.listenbrainz.org/1/popularity/recording',
                    {recording_mbids: [recId]}, (data,status) => {
                        const counts = Array.isArray(data) && data.find(row => row.recording_mbid === recId);
                        const rows = [];
                        if (counts && Number.isFinite(counts.total_listen_count))
                            rows.push([tr('Community listens'), counts.total_listen_count.toLocaleString(systemLocale)]);
                        if (counts && Number.isFinite(counts.total_user_count))
                            rows.push([tr('Unique listeners'), counts.total_user_count.toLocaleString(systemLocale)]);
                        finish('listen', rows, !data && status!==404 ? 'ListenBrainz request failed' : 'No online data available');
                    });
            });
        }, Math.max(500, 1100 - (Date.now() - brainzLastRequest)));
    }
    return [['MusicBrainz', record.music], ['ListenBrainz', record.listen]];
}
