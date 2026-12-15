// Animated starfield background
(function() {
    const canvas = document.getElementById('stars-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    window.addEventListener('resize', () => {
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        initStars();
    });

    const stars = [];
    const starCount = 400;

    class Star {
        constructor() {
            this.x = Math.random() * canvas.width;
            this.y = Math.random() * canvas.height;
            this.size = Math.random() * 2;
            this.speed = Math.random() * 0.5 + 0.1;
            this.opacity = Math.random();
            this.twinkleSpeed = Math.random() * 0.02 + 0.005;
            this.twinkleDirection = Math.random() > 0.5 ? 1 : -1;
            const r = Math.random();
            this.color = r < 0.6 ? '255,255,255' : (r < 0.8 ? '140,220,255' : '196,181,253');
        }

        update() {
            this.y += this.speed;
            if (this.y > canvas.height) {
                this.y = 0;
                this.x = Math.random() * canvas.width;
            }

            this.opacity += this.twinkleSpeed * this.twinkleDirection;
            if (this.opacity <= 0.2 || this.opacity >= 1) {
                this.twinkleDirection *= -1;
            }
        }

        draw() {
            ctx.fillStyle = 'rgba(' + this.color + ', ' + this.opacity + ')';
            ctx.shadowBlur = 2;
            ctx.shadowColor = 'rgba(' + this.color + ', 0.9)';
            ctx.beginPath();
            ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    function drawBackground() {
        const w = canvas.width, h = canvas.height;
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, '#0b0616');
        grad.addColorStop(0.5, '#05030c');
        grad.addColorStop(1, '#041019');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        // Soft violet glow top-left, cyan glow bottom-right
        let glow = ctx.createRadialGradient(w * 0.15, h * 0.1, 0, w * 0.15, h * 0.1, w * 0.55);
        glow.addColorStop(0, 'rgba(124, 58, 237, 0.14)');
        glow.addColorStop(1, 'rgba(124, 58, 237, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);

        glow = ctx.createRadialGradient(w * 0.9, h * 0.9, 0, w * 0.9, h * 0.9, w * 0.5);
        glow.addColorStop(0, 'rgba(34, 211, 238, 0.10)');
        glow.addColorStop(1, 'rgba(34, 211, 238, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);
    }

    function initStars() {
        stars.length = 0;
        for (let i = 0; i < starCount; i++) {
            stars.push(new Star());
        }
    }

    function animate() {
        drawBackground();

        stars.forEach(star => {
            star.update();
            star.draw();
        });

        requestAnimationFrame(animate);
    }

    initStars();
    animate();
})();

// Cursor trail effect
(function() {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    canvas.style.position = 'fixed';
    canvas.style.top = '0';
    canvas.style.left = '0';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '9999';
    document.body.appendChild(canvas);

    let width = canvas.width = window.innerWidth;
    let height = canvas.height = window.innerHeight;

    window.addEventListener('resize', () => {
        width = canvas.width = window.innerWidth;
        height = canvas.height = window.innerHeight;
    });

    const particles = [];

    class Particle {
        constructor(x, y) {
            this.x = x;
            this.y = y;
            this.size = Math.random() * 3 + 2;
            this.speedX = Math.random() * 2 - 1;
            this.speedY = Math.random() * 2 - 1;
            this.life = 1;
            const r = Math.random();
            this.color = r < 0.5 ? '140,220,255' : (r < 0.8 ? '196,181,253' : '255,255,255');
        }

        update() {
            this.x += this.speedX;
            this.y += this.speedY;
            this.life -= 0.02;
            if (this.size > 0.2) this.size -= 0.1;
        }

        draw() {
            ctx.fillStyle = 'rgba(' + this.color + ', ' + this.life * 0.85 + ')';
            ctx.shadowBlur = 10;
            ctx.shadowColor = 'rgba(' + this.color + ', 0.8)';
            ctx.beginPath();
            ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    let mouseX = 0;
    let mouseY = 0;
    let isOverContent = false;

    document.addEventListener('mousemove', function(e) {
        mouseX = e.clientX;
        mouseY = e.clientY;

        const punwrap = document.querySelector('.punwrap');
        if (punwrap) {
            const rect = punwrap.getBoundingClientRect();
            isOverContent = (
                mouseX >= rect.left &&
                mouseX <= rect.right &&
                mouseY >= rect.top &&
                mouseY <= rect.bottom
            );
        }

        if (!isOverContent) {
            for (let i = 0; i < 2; i++) {
                particles.push(new Particle(mouseX, mouseY));
            }
        }
    });

    function animate() {
        ctx.clearRect(0, 0, width, height);

        for (let i = particles.length - 1; i >= 0; i--) {
            particles[i].update();
            particles[i].draw();

            if (particles[i].life <= 0) {
                particles.splice(i, 1);
            }
        }

        if (particles.length > 100) {
            particles.splice(0, particles.length - 100);
        }

        requestAnimationFrame(animate);
    }

    animate();
})();

// ---- Shared HWID helper ----
// Remove legacy browser-stored invite records; the server is now the only invite store.
['inviteCodes','inviteMeta','usedInviteCodes','inviteHistory','ownerInviteUsed'].forEach(function(key){localStorage.removeItem(key);});
window.getDeviceHwid = function () {
    var hwid = localStorage.getItem('deviceHwid');
    if (!hwid) {
        function seg() { return Math.floor(Math.random() * 0xFFFF).toString(16).toUpperCase().padStart(4, '0'); }
        hwid = seg() + '-' + seg() + '-' + seg() + '-' + seg();
        localStorage.setItem('deviceHwid', hwid);
    }
    return hwid;
};

// ---- Login state and role-gated navigation ----
(function () {
    if (localStorage.getItem('ns_reset_users_v2') !== '1') {
        var wasAuthed = !!localStorage.getItem('authed');
        localStorage.setItem('users', '[]');
        localStorage.removeItem('profiles');
        localStorage.removeItem('hwidRequests');
        localStorage.removeItem('plan');
        localStorage.removeItem('authed');
        localStorage.removeItem('currentUser');
        localStorage.removeItem('user');
        Object.keys(localStorage).forEach(function (k) {
            if (k.indexOf('seen_') === 0) localStorage.removeItem(k);
        });
        localStorage.setItem('ns_reset_users_v2', '1');
        if (wasAuthed && !/login|register/i.test(location.pathname)) {
            location.replace('login.html');
            return;
        }
    }
    function escTxt(s){return String(s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
    function readJson(k,fb){try{var v=JSON.parse(localStorage.getItem(k)||'null');return v===null?fb:v;}catch(e){return fb;}}
    function isBannedUser(uName,uEmail){
        var bans=readJson('bans',[]);if(!Array.isArray(bans))return null;
        var now=Date.now(),uL=String(uName||'').toLowerCase(),eL=String(uEmail||'').toLowerCase();
        return bans.find(function(b){
            if(b.expires){var exp=new Date(b.expires+'T23:59:59').getTime();if(!isNaN(exp)&&exp<now)return false;}
            return (uL&&b.username&&b.username.toLowerCase()===uL)||(eL&&b.email&&b.email.toLowerCase()===eL);
        })||null;
    }

    var welcome=document.getElementById('brdwelcome');
    var authed=!!localStorage.getItem('authed');
    var name=localStorage.getItem('currentUser')||localStorage.getItem('user')||'';
    var users=readJson('users',[]);if(!Array.isArray(users))users=[];
    var account=users.find(function(u){return u.username&&u.username.toLowerCase()===name.toLowerCase()});
    if(authed&&(!account||isBannedUser(account.username,account.email))){
        var wasBanned=!!(account&&isBannedUser(account.username,account.email));
        localStorage.removeItem('authed');
        localStorage.removeItem('currentUser');
        localStorage.removeItem('user');
        localStorage.removeItem('plan');
        if(!/login|register/i.test(location.pathname)){location.replace(wasBanned?'login.html?banned=1':'login.html');return;}
        authed=false;name='';
    }

    var opts=readJson('boardOptions',{});
    if(opts&&typeof opts==='object'){
        if(opts.boardTitle&&String(opts.boardTitle).trim()){
            var bt=String(opts.boardTitle).trim();
            var titleLink=document.querySelector('#brdtitle h1 a');
            if(titleLink){
                if(/\.XYZ$/i.test(bt)){
                    titleLink.innerHTML=escTxt(bt.slice(0,-4))+'<span>'+escTxt(bt.slice(-4))+'</span>';
                }else{
                    titleLink.textContent=bt;
                }
            }
            if(document.title.indexOf('NightSwift.XYZ')!==-1){
                document.title=document.title.replace('NightSwift.XYZ',bt);
            }
        }
        var brdmain=document.getElementById('brdmain');
        if(brdmain){
            if(opts.maintenanceMode==='Yes'&&!document.getElementById('ns-maintenance')){
                var mDiv=document.createElement('div');
                mDiv.id='ns-maintenance';mDiv.className='block';
                mDiv.innerHTML='<h2><span>Maintenance mode</span></h2><div class="box"><div class="inbox"><p class="warntext" style="color:#FECC01;">Maintenance mode is currently enabled by an administrator.</p></div></div>';
                brdmain.insertBefore(mDiv,brdmain.firstChild);
            }
            if(opts.displayAnnouncement==='Yes'&&opts.announcementMessage&&String(opts.announcementMessage).trim()&&!document.getElementById('ns-announcement')){
                var aDiv=document.createElement('div');
                aDiv.id='ns-announcement';aDiv.className='block';
                aDiv.innerHTML='<h2><span>Announcement</span></h2><div class="box"><div class="inbox"><p>'+escTxt(opts.announcementMessage)+'</p></div></div>';
                brdmain.insertBefore(aDiv,brdmain.firstChild);
            }
        }
    }

    var plugs=readJson('boardPlugins',{});
    var guestOnlyTabs=['navuserlist','navsearch','navprofile','navpm','navgamble','navsubscribe','navadmin','navlogout'];
    guestOnlyTabs.forEach(function(id){var el=document.getElementById(id);if(el)el.style.display=authed?'':'none';});
    var adminNav=document.getElementById('navadmin');
    if(adminNav)adminNav.style.display=authed&&account&&['owner','admin'].indexOf((account.role||'').toLowerCase())!==-1?'':'none';
    if(plugs&&plugs.pmsEnabled===false){var pmNav=document.getElementById('navpm');if(pmNav)pmNav.style.display='none';}
    ['navregister','navlogin'].forEach(function(id){var el=document.getElementById(id);if(el)el.style.display=authed?'none':'';});
    var bell=document.querySelector('#brdmenu .nav-notifications');
    var showBell=authed&&!/register|login/i.test(location.pathname);
    if(bell)bell.style.display=showBell?'':'none';

    if(showBell&&bell){
        function getMyNotifs(){var list=readJson('notifications',[]);if(!Array.isArray(list))return [];var low=name.toLowerCase();return list.filter(function(n){return n.to&&(n.to==='*'||n.to.toLowerCase()===low);});}
        function markNotifRead(id){
            var list=readJson('notifications',[]);if(!Array.isArray(list))return;
            var low=name.toLowerCase();
            list.forEach(function(n){if(n.to&&(n.to==='*'||n.to.toLowerCase()===low)){if(!id||String(n.id)===String(id))n.read=true;}});
            localStorage.setItem('notifications',JSON.stringify(list));
            var token=localStorage.getItem('authToken')||'';
            if(token){var serverId=id&&String(id).indexOf('srv-')===0?String(id).slice(4):'';if(!id||serverId)fetch('/api/notifications/read',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token},body:JSON.stringify(id?{id:serverId}:{all:true})}).catch(function(){});}
        }
        var bellLink=bell.querySelector('a');
        var badge=document.createElement('span');
        badge.className='notif-count';badge.style.display='none';
        if(bellLink)bellLink.appendChild(badge);

        var dropdown=document.createElement('div');
        dropdown.id='ns-notif-dropdown';dropdown.style.display='none';
        bell.appendChild(dropdown);

        function renderNotifs(){
            var mine=getMyNotifs().slice().reverse();
            var unread=mine.filter(function(n){return !n.read;}).length;
            if(unread>0){badge.textContent=unread>99?'99+':String(unread);badge.style.display='';}
            else{badge.style.display='none';}

            var html='<div class="notif-head"><strong>Notifications</strong><button type="button" class="button" id="ns-notif-read-all">Mark all read</button></div><div class="notif-list">';
            if(!mine.length){
                html+='<div class="notif-empty">No notifications yet.</div>';
            }else{
                mine.slice(0,15).forEach(function(n){
                    html+='<a class="notif-item'+(n.read?'':' unread')+'" href="'+escTxt(n.link||'#')+'" data-nid="'+escTxt(n.id)+'">'
                        +'<div class="notif-text">'+escTxt(n.text)+'</div>'
                        +'<div class="notif-time">'+escTxt(n.time?new Date(n.time).toLocaleString():'')+'</div>'
                        +'</a>';
                });
            }
            html+='</div>';
            dropdown.innerHTML=html;

            var readAllBtn=dropdown.querySelector('#ns-notif-read-all');
            if(readAllBtn){
                readAllBtn.addEventListener('click',function(ev){
                    ev.preventDefault();ev.stopPropagation();
                    markNotifRead(null);renderNotifs();
                });
            }
            Array.prototype.forEach.call(dropdown.querySelectorAll('.notif-item'),function(item){
                item.addEventListener('click',function(ev){
                    var nid=item.getAttribute('data-nid');
                    markNotifRead(nid);
                    if(item.getAttribute('href')==='#'){ev.preventDefault();renderNotifs();}
                });
            });
        }
        renderNotifs();

        function syncServerNotifs(){
            var token=localStorage.getItem('authToken')||'';if(!token)return;
            fetch('/api/notifications',{headers:{authorization:'Bearer '+token}}).then(function(r){if(!r.ok)throw new Error('');return r.json();}).then(function(data){
                var local=readJson('notifications',[]);if(!Array.isArray(local))local=[];
                local=local.filter(function(n){return !n.serverId;});
                (data.notifications||[]).forEach(function(n){local.push({id:'srv-'+n.id,serverId:n.id,to:name,text:n.text,link:n.link,time:n.time,read:!!n.read});});
                localStorage.setItem('notifications',JSON.stringify(local));renderNotifs();
            }).catch(function(){});
        }
        syncServerNotifs();setInterval(syncServerNotifs,10000);

        if(bellLink){
            bellLink.addEventListener('click',function(ev){
                ev.preventDefault();ev.stopPropagation();
                renderNotifs();
                dropdown.style.display=dropdown.style.display==='none'?'block':'none';
            });
        }
        document.addEventListener('click',function(ev){
            if(!bell.contains(ev.target))dropdown.style.display='none';
        });
    }

    var activeMap={navindex:'index.html',navregister:'register.html',navlogin:'login.html',navsubscribe:'subscribe.html',navadmin:'admin.html',navprofile:'profile.html',navuserlist:'userlist.html',navsearch:'search.html',navpm:'pm.html',navgamble:'gamble.html'};
    Object.keys(activeMap).forEach(function(id){var el=document.getElementById(id);if(el)el.classList.toggle('isactive',location.pathname.toLowerCase().endsWith(activeMap[id]));});
    if(!authed){
        if(welcome){welcome.innerHTML='<p class="conl">You are not logged in.</p><p class="conr"><a href="register.html">Register</a> | <a href="login.html">Login</a></p><div class="clearer"></div>';}
        return;
    }
    if(!name)name='user';localStorage.setItem('seen_'+name,Date.now());
    if(welcome&&!document.getElementById('index-login-state')){
        var curUser=localStorage.getItem('currentUser')||name;
        welcome.innerHTML='<p class="conl">Logged in as <strong>'+escTxt(name)+'</strong><br /><a href="subscribe.html">Extend subscription</a></p>'
            +'<p class="conr">Topics: <a href="search.html?filter=posted&author='+encodeURIComponent(curUser)+'">Posted</a> | <a href="search.html?filter=new">New</a> | <a href="search.html?filter=active">Active</a> | <a href="search.html?filter=unanswered">Unanswered</a> &middot; <a href="profile.html">Profile</a> | <a href="#" id="logout-link">Logout</a></p><div class="clearer"></div>';
    }
    function logout(e){if(e)e.preventDefault();var token=localStorage.getItem('authToken')||'';if(token)fetch('/api/logout',{method:'POST',headers:{authorization:'Bearer '+token}}).catch(function(){});localStorage.removeItem('authToken');localStorage.removeItem('authed');localStorage.removeItem('currentUser');localStorage.removeItem('user');location.href='login.html';}
    var topLogout=document.getElementById('top-logout'),welcomeLogout=document.getElementById('logout-link');
    if(topLogout)topLogout.addEventListener('click',logout);if(welcomeLogout)welcomeLogout.addEventListener('click',logout);
})();
