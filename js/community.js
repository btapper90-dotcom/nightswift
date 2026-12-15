/* Same-origin requests to the Node community API. */
window.Community = (function () {
    function request(path, options) {
        options = options || {};
        var headers = Object.assign({}, options.headers || {}), token = localStorage.getItem('authToken') || '';
        if (token) headers.authorization = 'Bearer ' + token;
        if (options.body !== undefined) { headers['content-type'] = 'application/json'; options.body = JSON.stringify(options.body); }
        options.headers = headers;
        return fetch(path, options).catch(function(){throw new Error('The local site server is not reachable. Start NightSwift from its website folder and open http://localhost:3000.');}).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { if(r.status===404&&d.error==='API route not found.')throw new Error('This is an older NightSwift server process. Stop it with Ctrl+C and restart this website folder.'); throw new Error(d.error || 'Community API request failed.'); } return d; }); });
    }
    return {
        request:request,
        topics:function(){return request('/api/community/topics');}, topic:function(id){return request('/api/community/topics/'+encodeURIComponent(id));},
        createTopic:function(forum,title,body){return request('/api/community/topics',{method:'POST',body:{forum:forum,title:title,body:body}});},
        editTopic:function(id,title){return request('/api/community/topics/'+encodeURIComponent(id),{method:'PATCH',body:{title:title}});}, deleteTopic:function(id){return request('/api/community/topics/'+encodeURIComponent(id),{method:'DELETE'});},
        reply:function(id,body){return request('/api/community/topics/'+encodeURIComponent(id)+'/posts',{method:'POST',body:{body:body}});},
        vote:function(id,value){return request('/api/community/posts/'+encodeURIComponent(id)+'/reputation',{method:'POST',body:{vote:value}});},
        editPost:function(id,body){return request('/api/community/posts/'+encodeURIComponent(id),{method:'PATCH',body:{body:body}});}, deletePost:function(id){return request('/api/community/posts/'+encodeURIComponent(id),{method:'DELETE'});},
        report:function(postId,reason){return request('/api/community/reports',{method:'POST',body:{postId:postId,reason:reason}});},
        chat:function(){return request('/api/chat');},sendChat:function(text){return request('/api/chat',{method:'POST',body:{text:text}});},
        editChat:function(id,text){return request('/api/chat/'+encodeURIComponent(id),{method:'PATCH',body:{text:text}});},deleteChat:function(id){return request('/api/chat/'+encodeURIComponent(id),{method:'DELETE'});},
        users:function(){return request('/api/community/users');}
    };
})();
