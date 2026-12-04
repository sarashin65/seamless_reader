// Seamless Reader — ncode.syosetu.com 向けの content script
// 役割: 1)「次へ」をスクロールで自動読み込み 2) 現在位置のブックマーク保存 3)「後で読む」リストへの登録

var blocked = false; // 自動読み込み中は再入防止のために true になる
var novelId; // 現在のページ URL から取り出す小説ID（例: n1234ab）


window.onload = function () {
    // 「後で読む」ボタンをページに追加し、保存済みのブックマークを読み込む
    setReadLaterButton();

    chrome.storage.local.get(function (items) {
        console.log(items);
        bookmarkList = items;
    });

    // URL のパス切れ（/novelId/...）が十分あるときだけ novelId を設定する
    const url = location.href;
    var urlElements = url.split('/');
    if (urlElements.length >= 5) {
        novelId = urlElements[3];
        console.log(novelId);
    }
};

// 後で読む機能
// ページ上部に「後で読む」ボタンを追加し、押すと小説ごとの記録を chrome.storage.local に保存する
function setReadLaterButton() {
    const urlElements = location.href.split('/');
    // novelId を取り出せない URL（トップページ等）ではボタンを出さない
    if (urlElements.length < 5) {
        return;
    }
    var novelId = '';
    novelId = urlElements[3];
    // 保存するURLは常に小説のトップページ（続きはブックマーク側の番号から辿る）
    const url = `https://ncode.syosetu.com/${novelId}/`;
    const announce = document.getElementsByClassName('c-announce')[0];
    const menu = document.getElementsByClassName('c-menu__body')[0];

    // 小説ページなら本文の見出しから、続きページなら上部のannounce欄からタイトルを取る
    var title = '';
    if (urlElements.length === 5) {
        title = document.getElementsByClassName('p-novel__title')[0].textContent;
    }
    else if (urlElements.length === 6) {
        title = announce.getElementsByTagName('a')[0].textContent;
    }

    // ボタン本体（「後で読む」）を作る
    const laterButton = document.createElement('div');
    laterButton.id = 'later-button';
    const span = document.createElement('span');
    span.innerHTML = '後で読む';
    laterButton.appendChild(span);

    laterButton.addEventListener('click', function() {
        var entity = {};
        const date = new Date();
        // 後で読むやつはIDの頭に$をつける
        // （$なしのIDはスクロール保存による「現在位置」のブックマークで、
        //   popup.js / stock.js 側でこの $ で両者を区別している）
        entity['$'+novelId] = {
            "title": title,
            "url": url,
            "number": 0,
            "date": date.getTime()
        }
        console.log(entity);
        chrome.storage.local.set(entity, function () {
            console.log('readLaterList updated!');
            chrome.runtime.sendMessage({ message: "readLater"}, function (res) {
            });
            myAlert();
        });
    });
    
    const adjustLayout = document.getElementsByClassName('p-adjust-layout')[0];
    adjustLayout.insertAdjacentElement('beforebegin', laterButton);
}

// 登録完了のトースト（「登録されました」）を3秒間表示する
function myAlert() {
    var body = document.querySelector('body');
    var dialog = document.createElement('div');
    dialog.id = 'my-alert'
    var message = document.createElement('p');
    message.className = 'alert-message';
    message.innerHTML = '登録されました';
    var check = document.createElement('img');
    check.className = 'checkmark';
    check.src = chrome.runtime.getURL('images/checkmark.png');
    dialog.appendChild(check);
    dialog.appendChild(message);
    body.appendChild(dialog);

    setTimeout(function() {
        body.removeChild(dialog);
    }, 3000);
}

// popup.js からの「novelIdをくれ」メッセージへの返信
chrome.runtime.onMessage.addListener(function (req, sender, sendResponse) {
    if (req.message === 'novelId') {
        const url = location.href;
        var urlElements = url.split('/');
        var response = '';
        if (urlElements.length >= 5) {
            response = urlElements[3];
        }
        sendResponse(response);
    }
    return true
})

// ページ下部のページャーに「次」へのリンクがあるかどうか
function isExistNext() {
    var ret = false;
    var pager = document.getElementsByClassName('c-pager')[0];
    if (pager) {
        var pages = pager.getElementsByTagName('a');
        var pageList = Array.from(pages);
        pageList.forEach(e => {
            if (e.textContent.startsWith('次')) {
                ret = true;
            }
        });
    }
    return ret;
}

// スクロールが下端から4000px以内に入ると scrollBottom イベントを発火させる
var scrollBottomEvent = new Event('scrollBottom');
window.document.addEventListener('scroll', function () {
    var body = window.document.body;
    var html = window.document.documentElement;

    var scrollTop = body.scrollTop || html.scrollTop;
    var scrollBottom = html.scrollHeight - html.clientHeight - scrollTop;

    if (scrollBottom <= 4000) {
        window.document.dispatchEvent(scrollBottomEvent);
    }
});

// 次ページへのリンク（複数のページャーがある場合は一番下のものを使う）
function getNextPager() {
    const nextPages = document.getElementsByClassName('c-pager__item--next');
    const nextPage = nextPages[nextPages.length - 1];
    return nextPage;
}

// 取得したHTMLから本文（.p-novel）を取り出す
function getPost(content) {
    const post = content.getElementsByClassName('p-novel')[0];
    return post;
}

function getNextUrl() {
    const nextPager = getNextPager();
    const nextUrl = nextPager.href;
    return nextUrl;
}

// 現在のページの announce 欄から小説タイトルを取る
// （呼び出し側は nextContent を渡しているが、この関数は引数を取らず
//   現在表示中のドキュメントを読む点に注意）
function getNovelTitle() {
    const title = document.getElementsByClassName('c-announce')[0].getElementsByTagName('a')[0];
    const ret = title.textContent;
    return ret;
}

// scrollBottom イベント: 「次」があれば次ページをXHRで取得し、本文を今のページに連結する。
// 同時に (小説ID -> {タイトル, 読んだページURL, 話数, 日時}) をブックマークとして保存する。
document.addEventListener('scrollBottom', function () {
    if (isExistNext()) {
        if (blocked) return;
        blocked = true;
        const nextUrl = getNextUrl();
        console.log(nextUrl);

        var xhr = new XMLHttpRequest();
        xhr.open('GET', nextUrl, true);
        xhr.responseType = 'document';
        xhr.send();

        xhr.onload = function () {
            if (xhr.status !== 200) {
                console.log('access failed');
            }
            else {
                const nextContent = xhr.response;
                const nextPost = getPost(nextContent);

                // 最初のpagerは不要なので削除
                const nextPager = nextPost.getElementsByClassName('c-pager')[0];
                nextPost.removeChild(nextPager);

                const posts = document.getElementsByClassName('p-novel');
                const lastPost = posts[posts.length - 1];

                lastPost.insertAdjacentHTML('afterend', nextPost.outerHTML);
                nextPost.insertAdjacentHTML('beforebegin', '<p> <br><br> </p>');

                var entity = {};
                const novelTitle = getNovelTitle(nextContent);
                // URLのパス切れ4番目が話数（例: https://ncode.syosetu.com/n1234ab/5/ -> "5"）
                const number = nextUrl.split('/')[4];
                const date = new Date();
                // 小説IDをそのままキーにする（$なし = 現在位置のブックマーク）
                entity[novelId] = {
                    "title": novelTitle,
                    "url": nextUrl,
                    "number": number,
                    "date": date.getTime()
                }
                console.log(entity);
                chrome.storage.local.set(entity, function () {
                    console.log('bookmark updated!');
                    chrome.runtime.sendMessage({message: "update", novelId: novelId}, function (res) {
                    });
                });
            }
            blocked = false;
        }
    }
});
