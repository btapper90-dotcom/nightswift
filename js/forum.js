// Shared forum data layer (localStorage-backed)
window.Forum = (function () {
    var KEY = 'threads';
    var STRUCTURE_KEY = 'forumStructure';
    var OPTIONS_KEY = 'boardOptions';
    var PERMS_KEY = 'boardPermissions';
    var PLUGINS_KEY = 'boardPlugins';
    var BANS_KEY = 'bans';
    var REPORTS_KEY = 'reports';
    var PMS_KEY = 'privateMessages';
    var NOTIFS_KEY = 'notifications';
    var CENSOR_KEY = 'censoredWords';

    var DEFAULT_FORUMS = [
        {
            cat: 'Information',
            forums: [
                { id: 'announcements', name: 'Announcements', desc: 'News, updates and important notices.' },
                { id: 'rules', name: 'Rules', desc: 'Read before posting.' }
            ]
        },
        {
            cat: 'Community',
            forums: [
                { id: 'general', name: 'General', desc: 'Talk about anything related to the product.' },
                { id: 'support', name: 'Support', desc: 'Get help with keys, downloads and issues.' },
                { id: 'showcase', name: 'Showcase', desc: 'Show off your setups and results.' }
            ]
        }
    ];

    function readJson(key, fallback) {
        try {
            var val = JSON.parse(localStorage.getItem(key) || 'null');
            return val === null ? fallback : val;
        } catch (e) {
            return fallback;
        }
    }

    function writeJson(key, value) {
        localStorage.setItem(key, JSON.stringify(value));
    }

    function clone(obj) {
        return JSON.parse(JSON.stringify(obj));
    }

    function getStructure() {
        var s = readJson(STRUCTURE_KEY, null);
        if (!Array.isArray(s) || !s.length) {
            s = clone(DEFAULT_FORUMS);
            writeJson(STRUCTURE_KEY, s);
        }
        return s;
    }

    function saveStructure(s) {
        writeJson(STRUCTURE_KEY, s);
        syncForumsArray(s);
    }

    var FORUMS = getStructure();
    function syncForumsArray(s) {
        FORUMS.length = 0;
        s.forEach(function (c) { FORUMS.push(c); });
    }

    function slugify(name) {
        var base = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'forum';
        var id = base;
        var n = 2;
        while (forumById(id)) {
            id = base + '-' + n++;
        }
        return id;
    }

    function addCategory(name) {
        var clean = String(name || '').trim();
        if (!clean) return false;
        var s = getStructure();
        s.push({ cat: clean, forums: [] });
        saveStructure(s);
        return true;
    }

    function deleteCategory(catIdx) {
        var s = getStructure();
        if (catIdx < 0 || catIdx >= s.length) return false;
        s.splice(catIdx, 1);
        saveStructure(s);
        return true;
    }

    function addForum(catIdx, name, desc) {
        var clean = String(name || '').trim();
        if (!clean) return null;
        var s = getStructure();
        if (!s.length) s.push({ cat: 'General', forums: [] });
        var idx = (catIdx >= 0 && catIdx < s.length) ? catIdx : 0;
        var forum = {
            id: slugify(clean),
            name: clean,
            desc: String(desc || '').trim() || 'Community discussion.'
        };
        s[idx].forums.push(forum);
        saveStructure(s);
        return forum;
    }

    function deleteForum(fid) {
        var s = getStructure();
        var changed = false;
        s.forEach(function (cat) {
            var before = cat.forums.length;
            cat.forums = cat.forums.filter(function (f) { return f.id !== fid; });
            if (cat.forums.length !== before) changed = true;
        });
        if (changed) saveStructure(s);
        return changed;
    }

    function seed() {
        return [];
    }

    function all() {
        var t = readJson(KEY, null);
        if (!Array.isArray(t)) {
            t = seed();
            save(t);
        }
        return t;
    }

    function save(t) {
        writeJson(KEY, t);
    }

    function esc(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function fmtDate(iso) {
        return new Date(iso).toLocaleString();
    }

    function forumById(id) {
        var s = getStructure();
        for (var c = 0; c < s.length; c++) {
            for (var f = 0; f < s[c].forums.length; f++) {
                if (s[c].forums[f].id === id) return s[c].forums[f];
            }
        }
        return null;
    }

    function threadsIn(fid) {
        return all().filter(function (t) { return t.forum === fid; });
    }

    function topic(id) {
        var t = all();
        for (var i = 0; i < t.length; i++) if (t[i].id === id) return t[i];
        return null;
    }

    function stats(fid) {
        var ts = threadsIn(fid);
        var posts = ts.reduce(function (n, t) { return n + t.posts.length; }, 0);
        return { topics: ts.length, posts: posts };
    }

    function profileOf(user) {
        var p = readJson('profiles', {});
        if (p[user]) return p[user];
        var key = Object.keys(p).find(function (k) { return k.toLowerCase() === String(user || '').toLowerCase(); });
        return key ? p[key] : {};
    }

    function users() {
        var u = readJson('users', []);
        return Array.isArray(u) ? u : [];
    }

    function addThread(forum, title, author, body) {
        var t = all();
        var id = t.reduce(function (m, x) { return Math.max(m, x.id); }, 0) + 1;
        var now = new Date().toISOString();
        t.push({
            id: id,
            forum: forum,
            title: title,
            author: author,
            date: now,
            posts: [{ author: author, date: now, body: body }]
        });
        save(t);
        return id;
    }

    function addPost(tid, author, body) {
        var t = all();
        for (var i = 0; i < t.length; i++) {
            if (t[i].id === tid) {
                t[i].posts.push({ author: author, date: new Date().toISOString(), body: body });
                save(t);
                if (t[i].author && t[i].author.toLowerCase() !== String(author || '').toLowerCase()) {
                    addNotification(
                        t[i].author,
                        author + ' replied to "' + t[i].title + '"',
                        'viewtopic.html?tid=' + tid
                    );
                }
                return true;
            }
        }
        return false;
    }

    function deletePost(tid, postIdx) {
        var t = all();
        for (var i = 0; i < t.length; i++) {
            if (t[i].id === tid) {
                if (postIdx === 0 || t[i].posts.length <= 1) {
                    t.splice(i, 1);
                    save(t);
                    return 'thread';
                }
                if (postIdx > 0 && postIdx < t[i].posts.length) {
                    t[i].posts.splice(postIdx, 1);
                    save(t);
                    return 'post';
                }
            }
        }
        return false;
    }

    function deleteThread(tid) {
        var t = all();
        var next = t.filter(function (x) { return x.id !== tid; });
        if (next.length === t.length) return false;
        save(next);
        return true;
    }

    function getCensoredWords() {
        var list = readJson(CENSOR_KEY, []);
        return Array.isArray(list) ? list : [];
    }

    function saveCensoredWords(list) {
        writeJson(CENSOR_KEY, list);
    }

    function censorText(text) {
        var out = String(text || '');
        getCensoredWords().forEach(function (item) {
            if (!item || !item.word) return;
            var escaped = item.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            out = out.replace(new RegExp(escaped, 'gi'), item.replacement || '***');
        });
        return out;
    }

    function getOptions() {
        return Object.assign({
            boardTitle: 'NightSwift.XYZ',
            boardDescription: 'Welcome to NightSwift.',
            baseUrl: '',
            timezone: 'Eastern',
            defaultStyle: 'Cobalt',
            allowRegistrations: 'Yes',
            displayAnnouncement: 'No',
            announcementMessage: '',
            maintenanceMode: 'No'
        }, readJson(OPTIONS_KEY, {}));
    }

    function saveOptions(opts) {
        writeJson(OPTIONS_KEY, opts);
    }

    function getPermissions() {
        return Object.assign({
            bbcode: true,
            imgTag: true,
            requireGuestEmail: false
        }, readJson(PERMS_KEY, {}));
    }

    function savePermissions(perms) {
        writeJson(PERMS_KEY, perms);
    }

    function getPlugins() {
        return Object.assign({
            pmsEnabled: true,
            recaptchaEnabled: false,
            minDaysInactive: 28
        }, readJson(PLUGINS_KEY, {}));
    }

    function savePlugins(plugs) {
        writeJson(PLUGINS_KEY, plugs);
    }

    function formatPostHtml(text) {
        var perms = getPermissions();
        var safe = esc(censorText(text));
        if (perms.bbcode) {
            safe = safe
                .replace(/\[b\]([\s\S]*?)\[\/b\]/gi, '<strong>$1</strong>')
                .replace(/\[i\]([\s\S]*?)\[\/i\]/gi, '<em>$1</em>')
                .replace(/\[u\]([\s\S]*?)\[\/u\]/gi, '<span class="bbu">$1</span>')
                .replace(/\[code\]([\s\S]*?)\[\/code\]/gi, '<div class="codebox"><pre><code>$1</code></pre></div>')
                .replace(/\[quote\]([\s\S]*?)\[\/quote\]/gi, '<div class="quotebox"><blockquote><p>$1</p></blockquote></div>');
            if (perms.imgTag) {
                safe = safe.replace(/\[img\](https?:\/\/[^\s\[\]<>"']+)\[\/img\]/gi, '<img src="$1" alt="image" style="max-width:100%;border-radius:4px;" />');
            }
        }
        return safe.replace(/\n/g, '<br />');
    }

    function getBans() {
        var b = readJson(BANS_KEY, []);
        return Array.isArray(b) ? b : [];
    }

    function saveBans(bans) {
        writeJson(BANS_KEY, bans);
    }

    function findActiveBan(username, email) {
        var now = Date.now();
        var uLow = String(username || '').trim().toLowerCase();
        var eLow = String(email || '').trim().toLowerCase();
        return getBans().find(function (b) {
            if (b.expires) {
                var expTime = new Date(b.expires + 'T23:59:59').getTime();
                if (!isNaN(expTime) && expTime < now) return false;
            }
            var matchU = uLow && b.username && b.username.toLowerCase() === uLow;
            var matchE = eLow && b.email && b.email.toLowerCase() === eLow;
            return !!(matchU || matchE);
        }) || null;
    }

    function getReports() {
        var r = readJson(REPORTS_KEY, []);
        return Array.isArray(r) ? r : [];
    }

    function saveReports(reports) {
        writeJson(REPORTS_KEY, reports);
    }

    function addReport(report) {
        var list = getReports();
        list.push({
            id: Date.now() + Math.floor(Math.random() * 1000),
            tid: report.tid,
            postIdx: report.postIdx,
            topicTitle: report.topicTitle || '',
            author: report.author || '',
            excerpt: String(report.excerpt || '').slice(0, 140),
            reporter: report.reporter || '',
            reason: report.reason || '',
            date: new Date().toISOString(),
            read: false
        });
        saveReports(list);
    }

    function getPMs() {
        var pms = readJson(PMS_KEY, []);
        return Array.isArray(pms) ? pms : [];
    }

    function savePMs(pms) {
        writeJson(PMS_KEY, pms);
    }

    function getNotifications(username) {
        var list = readJson(NOTIFS_KEY, []);
        if (!Array.isArray(list)) return [];
        if (!username) return list;
        var low = username.toLowerCase();
        return list.filter(function (n) {
            return n.to && (n.to === '*' || n.to.toLowerCase() === low);
        });
    }

    function addNotification(to, text, link) {
        if (!to) return;
        var list = readJson(NOTIFS_KEY, []);
        if (!Array.isArray(list)) list = [];
        list.push({
            id: Date.now() + Math.floor(Math.random() * 10000),
            to: to,
            text: text,
            link: link || '',
            time: new Date().toISOString(),
            read: false
        });
        if (list.length > 100) list = list.slice(list.length - 100);
        writeJson(NOTIFS_KEY, list);
    }

    function markNotificationsRead(username, id) {
        var list = readJson(NOTIFS_KEY, []);
        if (!Array.isArray(list)) return;
        var low = String(username || '').toLowerCase();
        list.forEach(function (n) {
            if (n.to && (n.to === '*' || n.to.toLowerCase() === low)) {
                if (!id || n.id === id) n.read = true;
            }
        });
        writeJson(NOTIFS_KEY, list);
    }

    function roleOptions() {
        var base = ['member', 'moderator', 'admin', 'owner'];
        var custom = readJson('nsCustomGroups', []);
        if (Array.isArray(custom)) {
            custom.forEach(function (g) {
                var name = typeof g === 'string' ? g : (g && g.name);
                if (!name) return;
                var low = name.toLowerCase();
                if (low === 'members' || low === 'moderators' || low === 'administrators') return;
                if (!base.some(function (r) { return r.toLowerCase() === low; })) {
                    base.push(name);
                }
            });
        }
        return base;
    }

    function formatRoleLabel(role) {
        var r = String(role || 'member').trim();
        var low = r.toLowerCase();
        if (low === 'owner') return 'Owner';
        if (low === 'admin' || low === 'administrators') return 'Administrators';
        if (low === 'moderator' || low === 'moderators') return 'Moderators';
        if (low === 'member' || low === 'members' || !r) return 'Members';
        return r;
    }

    function setUserRole(username, newRole) {
        var cleanRole = String(newRole || '').trim();
        if (!username || !cleanRole) return false;
        if (cleanRole.toLowerCase() === 'owner') return false;
        var current = localStorage.getItem('currentUser') || '';
        if (String(username).toLowerCase() === current.toLowerCase()) return false;
        var list = users();
        var updated = false;
        list.forEach(function (u) {
            if (u.username && u.username.toLowerCase() === String(username).toLowerCase()) {
                u.role = cleanRole;
                updated = true;
            }
        });
        if (updated) {
            writeJson('users', list);
            addNotification(username, 'Your role was changed to ' + formatRoleLabel(cleanRole) + '.', 'profile.html');
        }
        return updated;
    }

    function getHwidLogs() {
        var logs = readJson('hwidLogs', []);
        return Array.isArray(logs) ? logs : [];
    }

    function addHwidLog(entry) {
        var logs = getHwidLogs();
        logs.push({
            username: entry.username || '',
            hwid: entry.hwid || '',
            role: entry.role || 'member',
            date: entry.date || new Date().toISOString()
        });
        if (logs.length > 200) logs = logs.slice(logs.length - 200);
        writeJson('hwidLogs', logs);
    }

    function hasActiveSubscription(acc) {
        if (!acc || !acc.plan) return false;
        if (acc.expireTime) {
            var exp = new Date(String(acc.expireTime).replace(' ', 'T')).getTime();
            if (!isNaN(exp) && exp < Date.now()) return false;
        }
        return true;
    }

    function fmtSubTimestamp(ts) {
        var d = new Date(ts);
        var pad = function (n) { return String(n).padStart(2, '0'); };
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
            pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    }

    function grantSubscription(username, game, plan, days, grantedBy) {
        var list = users();
        var updated = null;
        var base = Date.now();
        list.forEach(function (u) {
            if (!u.username || u.username.toLowerCase() !== String(username).toLowerCase()) return;
            if (u.expireTime) {
                var prev = new Date(String(u.expireTime).replace(' ', 'T')).getTime();
                if (!isNaN(prev) && prev > base) base = prev;
            }
            var exp = (days === 'lifetime' || days <= 0) ? '2099-12-31 23:59:59' : fmtSubTimestamp(base + (Number(days) || 30) * 86400000);
            u.plan = plan || (days === 'lifetime' ? 'Lifetime' : (days + ' days'));
            u.game = game || 'Counter-Strike 2';
            u.expireTime = exp;
            u.subGrantedBy = grantedBy || 'admin';
            u.subGrantedAt = new Date().toISOString();
            u.subRedirectPending = true;
            updated = u;
        });
        if (!updated) return null;
        writeJson('users', list);
        var profs = readJson('profiles', {});
        if (!profs[updated.username]) profs[updated.username] = {};
        profs[updated.username].plan = updated.plan;
        writeJson('profiles', profs);
        var cur = localStorage.getItem('currentUser') || '';
        if (cur.toLowerCase() === updated.username.toLowerCase()) {
            localStorage.setItem('plan', updated.plan);
        }
        addNotification(updated.username, 'You received a subscription (' + updated.game + ' — ' + updated.plan + '). Download is now unlocked!', 'download.html');
        return updated;
    }

    function revokeSubscription(username) {
        var list = users();
        var targetName = '';
        list.forEach(function (u) {
            if (!u.username || u.username.toLowerCase() !== String(username).toLowerCase()) return;
            targetName = u.username;
            u.plan = '';
            u.game = '';
            u.expireTime = '';
            u.subRedirectPending = false;
        });
        if (!targetName) return false;
        writeJson('users', list);
        var profs = readJson('profiles', {});
        if (profs[targetName]) {
            profs[targetName].plan = '';
            writeJson('profiles', profs);
        }
        var cur = localStorage.getItem('currentUser') || '';
        if (cur.toLowerCase() === targetName.toLowerCase()) {
            localStorage.removeItem('plan');
        }
        return true;
    }

    return {
        FORUMS: FORUMS,
        getStructure: getStructure,
        saveStructure: saveStructure,
        addCategory: addCategory,
        deleteCategory: deleteCategory,
        addForum: addForum,
        deleteForum: deleteForum,
        all: all,
        save: save,
        esc: esc,
        fmtDate: fmtDate,
        forumById: forumById,
        threadsIn: threadsIn,
        topic: topic,
        stats: stats,
        profileOf: profileOf,
        users: users,
        addThread: addThread,
        addPost: addPost,
        deletePost: deletePost,
        deleteThread: deleteThread,
        getCensoredWords: getCensoredWords,
        saveCensoredWords: saveCensoredWords,
        censorText: censorText,
        formatPostHtml: formatPostHtml,
        getOptions: getOptions,
        saveOptions: saveOptions,
        getPermissions: getPermissions,
        savePermissions: savePermissions,
        getPlugins: getPlugins,
        savePlugins: savePlugins,
        getBans: getBans,
        saveBans: saveBans,
        findActiveBan: findActiveBan,
        getReports: getReports,
        saveReports: saveReports,
        addReport: addReport,
        getPMs: getPMs,
        savePMs: savePMs,
        getNotifications: getNotifications,
        addNotification: addNotification,
        markNotificationsRead: markNotificationsRead,
        roleOptions: roleOptions,
        formatRoleLabel: formatRoleLabel,
        setUserRole: setUserRole,
        getHwidLogs: getHwidLogs,
        addHwidLog: addHwidLog,
        hasActiveSubscription: hasActiveSubscription,
        fmtSubTimestamp: fmtSubTimestamp,
        grantSubscription: grantSubscription,
        revokeSubscription: revokeSubscription
    };
})();
