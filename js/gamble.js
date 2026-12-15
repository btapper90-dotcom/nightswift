(function () {
    var token = localStorage.getItem('authToken') || '';
    var balance = document.getElementById('gamble-balance');
    var daysInput = document.getElementById('gamble-days');
    var playButton = document.getElementById('gamble-play');
    var resultText = document.getElementById('gamble-result');
    var oddsText = document.getElementById('gamble-odds');
    var coin = document.getElementById('gamble-coin');
    var welcome = document.getElementById('welcome-text');
    var dayMs = 86400000;
    var coinRotation = 0;
    var coinShowsTails = false;

    function request(url, options) {
        options = options || {};
        options.headers = Object.assign({ 'authorization': 'Bearer ' + token }, options.headers || {});
        return fetch(url, options).then(function (response) {
            return response.json().then(function (data) {
                if (!response.ok) throw new Error(data.error || 'Request failed.');
                return data;
            });
        });
    }

    function render(account) {
        if (welcome) welcome.textContent = 'Logged in as ' + account.username + '.';
        var expiry = account.expireTime ? new Date(account.expireTime).getTime() : 0;
        var active = !!account.plan && Number.isFinite(expiry) && expiry > Date.now();
        if (!active) {
            balance.textContent = 'An active subscription is required to play.';
            oddsText.textContent = 'Win chance appears when you have an active plan.';
            daysInput.disabled = true;
            playButton.disabled = true;
            return;
        }
        if (String(account.plan).toLowerCase() === 'lifetime' || expiry >= Date.parse('2099-01-01T00:00:00.000Z')) {
            balance.textContent = 'Lifetime subscriptions are not eligible to play.';
            oddsText.textContent = 'Lifetime plans cannot bet.';
            daysInput.disabled = true;
            playButton.disabled = true;
            return;
        }
        var remainingMs = expiry - Date.now();
        var remainingDays = Math.max(1,Math.ceil(remainingMs / dayMs));
        var maxBet = Math.max(0, Math.min(365, Math.floor(remainingMs / dayMs)));
        var oddsDenominator = remainingDays + 35;
        balance.textContent = 'Your subscription is ready.';
        oddsText.textContent = 'Tails win chance: ' + (100/oddsDenominator).toFixed(2) + '% (1 in ' + oddsDenominator + ').';
        daysInput.min = '1';
        daysInput.step = '1';
        daysInput.max = String(maxBet);
        daysInput.value = String(Math.min(1, maxBet));
        daysInput.disabled = maxBet < 1;
        playButton.disabled = daysInput.disabled;
        if (daysInput.disabled) balance.textContent = 'You need more subscription time to place a wager.';
    }

    function loadAccount() {
        return request('/api/me').then(function (data) {
            render(data.account);
            return data.account;
        });
    }

    if (!token || !localStorage.getItem('authed')) {
        location.replace('login.html');
        return;
    }

    loadAccount().catch(function (error) {
        balance.textContent = error.message === 'Failed to fetch' ? 'Account server unavailable.' : error.message;
        oddsText.textContent = 'Bet odds are unavailable until the server responds.';
        daysInput.disabled = true;
        playButton.disabled = true;
    });

    playButton.addEventListener('click', function () {
        var days = Number(daysInput.value);
        var maximum = Number(daysInput.max);
        if (!Number.isInteger(days) || days < 1 || days > maximum) {
            resultText.textContent = 'Enter a whole-day wager within your available balance.';
            return;
        }
        playButton.disabled = true;
        resultText.textContent = 'Bet placed: ' + days + ' day' + (days===1?'':'s') + '. Flipping…';
        request('/api/gamble', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ days: days })
        }).then(function (outcome) {
            var tails = !!outcome.won;
            coinRotation += 1800 + (tails !== coinShowsTails ? 180 : 0);
            coinShowsTails = tails;
            coin.style.transform = 'rotateY(' + coinRotation + 'deg)';
            return new Promise(function (resolve) { window.setTimeout(resolve, 1500); }).then(function () {
                resultText.textContent = tails ? 'Tails — you won your wager! Odds were 1 in ' + outcome.oddsDenominator + '.' : (outcome.subscriptionEnded ? 'Heads — your subscription has ended.' : 'Heads — you lost your wager. Odds were 1 in ' + outcome.oddsDenominator + '.');
                return loadAccount();
            });
        }).catch(function (error) {
            resultText.textContent = error.message;
            return loadAccount().catch(function () {});
        }).finally(function () {
            playButton.disabled = daysInput.disabled;
        });
    });
})();
