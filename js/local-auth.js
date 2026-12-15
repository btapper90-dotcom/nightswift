(function () {
    'use strict';

    var isFileMode = location.protocol === 'file:';
    var encoder = new TextEncoder();

    function readUsers() {
        try {
            var users = JSON.parse(localStorage.getItem('users') || '[]');
            return Array.isArray(users) ? users : [];
        } catch (error) {
            return [];
        }
    }

    function toHex(bytes) {
        return Array.from(new Uint8Array(bytes)).map(function (value) {
            return value.toString(16).padStart(2, '0');
        }).join('');
    }

    function fromHex(value) {
        var bytes = new Uint8Array(value.length / 2);
        for (var i = 0; i < bytes.length; i++) bytes[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
        return bytes;
    }

    async function passwordHash(password, saltHex) {
        if (!window.crypto || !window.crypto.subtle || !window.crypto.getRandomValues) {
            throw new Error('This browser does not support local sign-in. Open the files in an up-to-date browser.');
        }
        var salt = saltHex ? fromHex(saltHex) : window.crypto.getRandomValues(new Uint8Array(16));
        var key = await window.crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
        var bits = await window.crypto.subtle.deriveBits({ name: 'PBKDF2', salt: salt, iterations: 150000, hash: 'SHA-256' }, key, 256);
        return { salt: saltHex || toHex(salt), hash: toHex(bits) };
    }

    function currentStoredUsers() {
        var users = readUsers();
        localStorage.setItem('users', JSON.stringify(users));
        return users;
    }

    async function register(details) {
        var users = currentStoredUsers();
        if (users.some(function (user) { return user.username && user.username.toLowerCase() === details.username.toLowerCase(); })) {
            throw new Error('That username is already registered in this browser.');
        }
        var derived = await passwordHash(details.password);
        var account = {
            username: details.username,
            email: details.email || '',
            role: users.length ? 'member' : 'owner',
            createdAt: new Date().toISOString(),
            timezone: details.timezone || '',
            dst: !!details.dst,
            hwid: window.getDeviceHwid ? window.getDeviceHwid() : '',
            localPasswordSalt: derived.salt,
            localPasswordHash: derived.hash
        };
        users.push(account);
        localStorage.setItem('users', JSON.stringify(users));
        return account;
    }

    async function login(username, password) {
        var users = readUsers();
        var account = users.find(function (user) {
            return user.username && user.username.toLowerCase() === username.toLowerCase();
        });
        if (!account && users.length === 0) {
            var firstPassword = await passwordHash(password);
            account = {
                username: username,
                email: '',
                role: 'owner',
                createdAt: new Date().toISOString(),
                timezone: '',
                dst: false,
                hwid: window.getDeviceHwid ? window.getDeviceHwid() : '',
                localPasswordSalt: firstPassword.salt,
                localPasswordHash: firstPassword.hash
            };
            users.push(account);
            localStorage.setItem('users', JSON.stringify(users));
        }
        if (!account || !account.localPasswordSalt || !account.localPasswordHash) {
            throw new Error('No local account with a saved password was found in this browser. Use Register to create one.');
        }
        var derived = await passwordHash(password, account.localPasswordSalt);
        if (derived.hash !== account.localPasswordHash) throw new Error('Wrong username or password.');
        return account;
    }

    function showLocalModeNote() {
        if (!isFileMode) return;
        var form = document.getElementById('register');
        if (!form) return;
        var email = document.getElementById('fld_email1');
        var invite = document.getElementById('fld_invite');
        if (email) email.required = false;
        if (invite) invite.required = false;
        var note = document.createElement('p');
        note.className = 'forminfo';
        note.textContent = 'Local file mode: accounts are saved only in this browser. The first account becomes the local owner. This is for personal/offline use, not a secure public site.';
        form.insertBefore(note, form.firstChild);
    }

    window.NightSwiftLocalAuth = {
        isFileMode: isFileMode,
        register: register,
        login: login,
        showLocalModeNote: showLocalModeNote
    };
}());
