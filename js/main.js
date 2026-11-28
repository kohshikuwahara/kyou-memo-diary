import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getDatabase, ref, push, set, update, remove, onValue }
from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";
import { firebaseConfig } from "../config.js";   //キーは config.js に書く

const app = initializeApp(firebaseConfig);
const db  = getDatabase(app);   //RealtimeDBに接続

/*
  データの置き場所
  cards/あいことば/こどものなまえ/2026-11-28 … こどもの1日1枚のカード（日付がキーなので1日1枚）
  notes/あいことば/こどものなまえ/ユニークKEY … おやだけのメモ
  pet/あいことば/こどものなまえ             … キャラの育ち具合
*/

//======================
// 選択肢
//======================
const MOODS = [
  { v: 5, em: "😄", label: "とてもいい" },
  { v: 4, em: "🙂", label: "いい" },
  { v: 3, em: "😐", label: "ふつう" },
  { v: 2, em: "😢", label: "かなしい" },
  { v: 1, em: "😣", label: "つらい" }
];
const SCHOOLS = [
  { v: "want",    em: "🏫", label: "いきたい" },
  { v: "notwant", em: "🏠", label: "いきたくない" },
  { v: "unsure",  em: "🤔", label: "なやんでる" },
  { v: "talk",    em: "🙋", label: "そうだんしたい" }
];
//おやが記録する出席（こどもには見えない）
const ATTENDS = [
  { v: "went",   label: "行けた" },
  { v: "late",   label: "遅刻" },
  { v: "room",   label: "別室" },
  { v: "early",  label: "早退" },
  { v: "absent", label: "休み" }
];
const REACTIONS = ["👍 よんだよ", "🤗 ぎゅー", "💬 あとで話そう", "🌟 えらかったね"];
const NOTE_TAGS = ["👀 気になる様子", "📝 先生とのやりとり", "🤒 体調", "😊 よかったこと"];

//そだてるキャラ（need = カードを書いた日数）
const PET_STAGES = [
  { need: 0,  face: "🥚", name: "たまご" },
  { need: 1,  face: "🐣", name: "うまれたて" },
  { need: 3,  face: "🐥", name: "ひよこ" },
  { need: 7,  face: "🐤", name: "ことり" },
  { need: 14, face: "🦜", name: "おしゃべりバード" },
  { need: 30, face: "🦚", name: "ひかりのとり" }
];

//======================
// 状態
//======================
let myRole = "", myName = "", child = "", family = "";
let cards = {};          //受信したカード { "2026-11-28": {...} }
let attends = {};        //おやが記録した出席 { "2026-11-28": "went" }
let stops = [];          //部屋を出るときに受信を止める関数たち
let ready = false;       //最初の読み込みが終わったか（終わる前はアニメーションしない）
let petGrowth = 0, petStage = 0;
let selMood = null, selSchool = null, editing = false;
let selDay = "";         //おや：カレンダーで選んでいる日
let viewMonth = new Date();
let noteTag = "";

//======================
// 便利な関数
//======================
//Firebaseの保存先に使えない文字（. # $ [ ] /）を取り除く
function toKey(str) { return str.replace(/[.#$\[\]\/]/g, ""); }
//日付を "2026-11-28" の形にする（カードのキーに使う）
function dayKey(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
//"2026-11-28" → "11月28日（土）"
function dayLabel(key) {
  const [y, m, d] = key.split("-").map(Number);
  const week = ["日","月","火","水","木","金","土"][new Date(y, m - 1, d).getDay()];
  return m + "月" + d + "日（" + week + "）";
}
function timeLabel(ms) {
  const d = new Date(ms);
  return (d.getMonth() + 1) + "/" + d.getDate() + " " + d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0");
}
function moodOf(v)   { return MOODS.find(function(m) { return m.v === v; }); }
function schoolOf(v) { return SCHOOLS.find(function(s) { return s.v === v; }); }
//「気になるサイン」の日か
function isHard(c) { return c && (c.mood <= 2 || c.school === "notwant" || c.school === "talk"); }
//新しい日付が上になるように並べたキー
function sortedKeys() { return Object.keys(cards).sort().reverse(); }

//カードの中身（こども・おや共通）を作る
function cardBody(key, c) {
  const $c = $('<div class="card">');
  $c.append($('<div class="date">').text(dayLabel(key)));
  const m = moodOf(c.mood), s = schoolOf(c.school);
  const $faces = $('<div class="faces">');
  if (m) $faces.append($("<span>").text(m.em + " " + m.label));
  if (s) $faces.append($("<span>").text(s.em + " " + s.label));
  $c.append($faces);
  if (c.note) $c.append($('<div class="text">').text(c.note));   //.text() でタグを無効化して安全に表示
  return $c;
}

//前回入れた内容を覚えておく（使えない環境でもエラーにしない）
try {
  $("#family").val(localStorage.getItem("kyou_family") || "");
  const r = localStorage.getItem("kyou_role");
  if (r) selectRole(r);
} catch (e) {}

//======================
// 0.入室
//======================
function selectRole(r) {
  myRole = r;
  $(".roles button").removeClass("on");
  $('.roles button[data-role="' + r + '"]').addClass("on");
  if (r === "parent") {
    $("#uname-label").text("あなたのなまえ");
    $("#uname").attr("placeholder", "ママ");
    $("#child-name-box").removeClass("hidden");
  } else {
    $("#uname-label").text("なまえ");
    $("#uname").attr("placeholder", "たろう");
   
        $("#child-name-box").addClass("hidden");
  }
  //おや・こどもで、それぞれ前回入れた名前を出す
  try {
    $("#uname").val(localStorage.getItem(r === "parent" ? "kyou_parent" : "kyou_child") || "");
    $("#childname").val(localStorage.getItem("kyou_child") || "");
  } catch (e) {}
}
$(".roles button").on("click", function() { selectRole($(this).attr("data-role")); });

$("#enter").on("click", function() {
  myName = $("#uname").val().trim();
  family = toKey($("#family").val().trim());
  child  = myRole === "parent" ? toKey($("#childname").val().trim()) : toKey(myName);
  if (!myRole)    { alert("「こども」か「おや」を選んでください"); return; }
  if (!myName)    { alert("なまえを入れてください"); return; }
  if (!child)     { alert("こどものなまえを入れてください"); return; }
  if (!family)    { alert("家族のあいことばを入れてください"); return; }
  try {
    
   if (myRole === "parent") localStorage.setItem("kyou_parent", myName);
    localStorage.setItem("kyou_family", family);
    localStorage.setItem("kyou_child", child);
    localStorage.setItem("kyou_role", myRole);
  } catch (e) {}

  $("#login").addClass("hidden");
  if (myRole === "child") startChild(); else startParent();
});

//でる
$(".leave").on("click", function() {
  stops.forEach(function(stop) { stop(); });   //受信を止める
  stops = [];
  cards = {};
  attends = {};
  notes = {};
  ready = false;
  $("#child-view, #parent-view").addClass("hidden");
  $("#login").removeClass("hidden");
});

//カードを受信する（こども・おや共通）
function listenCards(onChange) {
  const cardsRef = ref(db, "cards/" + family + "/" + child);
  //onValue は、最初に1回と、中身が変わるたびに呼ばれる
  const stop = onValue(cardsRef, function(snap) {
    const before = cards;
    cards = snap.val() || {};
    onChange(before);
    ready = true;
  });
  stops.push(stop);
}

//=====================================================
// こどもの画面
//=====================================================
function startChild() {
  $("#c-sub").text("🧒 " + myName);
  $("#child-view").removeClass("hidden");

  //選択肢のボタンを作る
  $("#c-mood").empty();
  MOODS.forEach(function(m) {
    $("#c-mood").append(
      $("<button>").attr("data-v", m.v)
        .append($('<span class="em">').text(m.em), $("<span>").text(m.label))
    );
  });
  $("#c-school").empty();
  SCHOOLS.forEach(function(s) {
    $("#c-school").append(
      $("<button>").attr("data-v", s.v)
        .append($('<span class="em">').text(s.em), $("<span>").text(s.label))
    );
  });
  resetForm();

  //キャラの育ち具合を読む（どの端末でも同じキャラになる）
  petGrowth = 0; petStage = 0;
  const stopPet = onValue(ref(db, "pet/" + family + "/" + child), function(snap) {
    const saved = snap.val() ? snap.val().growth : 0;
    if (saved > petGrowth) petGrowth = saved;
    petStage = stageOf(petGrowth);
    renderPet(false);
  }, { onlyOnce: true });

  listenCards(function(before) {
    //おやからの返事が新しく付いたら、ハートを飛ばす
    if (ready) {
      for (const k in cards) {
        const was = before[k] ? before[k].reaction : null;
        if (cards[k].reaction && cards[k].reaction !== was) flyHeart();
      }
    }
    renderChild();
  });
}

function resetForm() {
  selMood = null; selSchool = null; editing = false;
  $("#c-mood button, #c-school button").removeClass("on");
  $("#c-note").val("");
  $("#c-send").prop("disabled", true);
}

//選ぶ
$("#c-mood").on("click", "button", function() {
  selMood = Number($(this).attr("data-v"));
  $("#c-mood button").removeClass("on");
  $(this).addClass("on");
  $("#c-send").prop("disabled", !(selMood && selSchool));
});
$("#c-school").on("click", "button", function() {
  selSchool = $(this).attr("data-v");
  $("#c-school button").removeClass("on");
  $(this).addClass("on");
  $("#c-send").prop("disabled", !(selMood && selSchool));
});

//1.送信処理（日付は自動。同じ日は上書きされるので1日1枚）
$("#c-send").on("click", function() {
  const today = dayKey(new Date());
  const old = cards[today] || {};
  const card = {
    mood: selMood,
    school: selSchool,
    note: $("#c-note").val().trim(),
    time: Date.now()
  };
  if (old.reaction) card.reaction = old.reaction;   //かきなおしても、おやの返事は残す
  set(ref(db, "cards/" + family + "/" + child + "/" + today), card);
  resetForm();
});

//かきなおす
$("#c-today").on("click", ".edit", function() {
  const c = cards[dayKey(new Date())];
  editing = true;
  selMood = c.mood; selSchool = c.school;
  $('#c-mood button[data-v="' + c.mood + '"]').addClass("on");
  $('#c-school button[data-v="' + c.school + '"]').addClass("on");
  $("#c-note").val(c.note || "");
  $("#c-send").prop("disabled", false);
  renderChild();
});

//2.削除処理（きょうのカードを けす）
$("#c-today").on("click", ".del", function() {
  if (!confirm("きょうのカードを けしますか？")) return;
  remove(ref(db, "cards/" + family + "/" + child + "/" + dayKey(new Date())));
});

function renderChild() {
  const today = dayKey(new Date());
  const c = cards[today];

  //きょうのカード：まだなら入力、送ったら表示
  if (c && !editing) {
    $("#c-form").addClass("hidden");
    $("#c-today").removeClass("hidden");
    const $card = cardBody(today, c);
    if (c.reaction) $card.append($('<div class="reply">').text("おうちの人より：" + c.reaction));
    $card.append($('<div class="actions">').append(
      $('<button class="sub-btn edit">').text("かきなおす"),
      $('<button class="sub-btn danger del">').text("けす")
    ));
    $("#c-today-card").empty().append($card);
  } else {
    $("#c-form").removeClass("hidden");
    $("#c-today").addClass("hidden");
    $("#c-form-title").text(editing ? "きょうのカード（かきなおし）" : "きょうのカード");
  }

  //これまでのカード（きょう以外、新しい順）
  const $list = $("#c-list").empty();
  const keys = sortedKeys().filter(function(k) { return k !== today; });
  if (keys.length === 0) {
    $list.append($('<div class="empty">').text("まだ ないよ。まいにち 1まい かいてみよう"));
  }
  keys.forEach(function(k) {
    const $card = cardBody(k, cards[k]);
    if (cards[k].reaction) $card.append($('<div class="reply">').text("おうちの人より：" + cards[k].reaction));
    $list.append($card);
  });

  renderPet(ready);
}

//======================
// そだてるキャラ
//======================
function stageOf(n) {
  let st = 0;
  PET_STAGES.forEach(function(p, i) { if (n >= p.need) st = i; });
  return st;
}

function renderPet(animate) {
  const days = Object.keys(cards).length;   //カードを書いた日数
  let hearts = 0;
  for (const k in cards) if (cards[k].reaction) hearts++;

  //カードを消しても、育った分は減らない
  if (days > petGrowth) {
    petGrowth = days;
    set(ref(db, "pet/" + family + "/" + child), { growth: petGrowth });
  }
  const newStage = stageOf(petGrowth);
  const p = PET_STAGES[newStage];
  $("#pet-face").text(p.face);
  $("#pet-name").text(p.name);
  $("#pet-hearts").text(hearts);

  const next = PET_STAGES[newStage + 1];
  if (next) {
    const pct = Math.round((petGrowth - p.need) / (next.need - p.need) * 100);
    $("#pet-bar").css("width", pct + "%");
    $("#pet-next").text("つぎの しんか まで あと " + (next.need - petGrowth) + " 日");
  } else {
    $("#pet-bar").css("width", "100%");
    $("#pet-next").text("さいごまで そだったよ！ これからも いっしょだよ");
  }

  if (animate && newStage > petStage) {
    playAnim("evolve");
    $("#pet-msg").text("✨ " + p.name + " に しんかした！ ✨").fadeIn(200).delay(1600).fadeOut(400);
  } else if (animate) {
    playAnim("bounce");
  }
  petStage = newStage;
}
function playAnim(name) {
  const $f = $("#pet-face").removeClass("bounce evolve");
  void $f[0].offsetWidth;   //アニメーションを最初からやり直すためのおまじない
  $f.addClass(name);
}
function flyHeart() {
  const $h = $('<span class="heart">').text("💖");
  $("#pet").append($h);
  setTimeout(function() { $h.remove(); }, 1500);
}

//=====================================================
// おやの画面
//=====================================================
let notes = {};          //おやのメモ { ユニークKEY: {day, tag, text, ...} }
//グラフの色（出席の選択肢と同じ順番）
const ATTEND_COLORS = { went: "#9fd4b6", late: "#f5d97a", room: "#a9c9ef", early: "#f5bd8a", absent: "#e6b3b3" };
//カレンダーに出す出席の1文字
const ATTEND_MARKS  = { went: "◯", late: "遅", room: "別", early: "早", absent: "休" };

function startParent() {
  $("#p-title").text(child + " のきょう");
  $("#p-sub").text("👩 " + myName + " で参加中");
  $("#parent-view").removeClass("hidden");
  selDay = dayKey(new Date());
  viewMonth = new Date();

  //メモのタグ
  $("#n-tags").empty();
  NOTE_TAGS.forEach(function(t) { $("#n-tags").append($("<button>").text(t).attr("data-tag", t)); });

  //グラフの色の説明
  $("#chart-legend").empty();
  ATTENDS.forEach(function(a) {
    $("#chart-legend").append($("<span>").text(a.label).css("--c", ATTEND_COLORS[a.v]));
  });
  $("#chart-legend").append($("<span>").text("🏠 ＝ こどもの「いきたくない」").css("--c", "transparent"));

  //カードを受信する
  listenCards(function() { renderParent(); });

  //出席の記録を受信する
  stops.push(onValue(ref(db, "attend/" + family + "/" + child), function(snap) {
    attends = snap.val() || {};
    renderParent();
  }));

  //おやのメモを受信する
  stops.push(onValue(ref(db, "notes/" + family + "/" + child), function(snap) {
    notes = snap.val() || {};
    renderParent();
  }));
}

//タブきりかえ
$(".tabs button").on("click", function() {
  $(".tabs button").removeClass("on");
  $(this).addClass("on");
  const tab = $(this).attr("data-tab");
  $("#tab-today").toggleClass("hidden", tab !== "today");
  $("#tab-review").toggleClass("hidden", tab !== "review");
});

//月をうごかす
$("#prev").on("click", function() { viewMonth.setMonth(viewMonth.getMonth() - 1); renderCalendar(); });
$("#next").on("click", function() { viewMonth.setMonth(viewMonth.getMonth() + 1); renderCalendar(); });

function renderParent() {
  //タブ1：きょう
  renderSigns();
  renderCalendar();
  renderDetail();
  renderDayMemos();
  //タブ2：ふりかえり
  renderWeekChart();
  renderTrendChart();
  renderNoteList();
}

//======================
// タブ1：きょう
//======================

//お知らせ（この7日間）
function renderSigns() {
  let hard = 0, written = 0;
  const talkDays = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = dayKey(d);
    const c = cards[key];
    if (c) written++;
    if (isHard(c)) hard++;
    if (c && c.school === "talk") talkDays.push(dayLabel(key));
  }
  const $s = $("#signs").empty();

  //「そうだんしたい」は一番目立つように出す
  if (talkDays.length > 0) {
    $s.append($('<div class="alert talk">').text(
      "🙋 「そうだんしたい」がありました（" + talkDays.join("・") + "）。" +
      "責めずに、まずは話を聞いてみましょう。"
    ));
  }
  if (hard >= 3) {
    $s.append($('<div class="alert">').text(
      "この7日間で、つらそうな日が " + hard + " 日ありました。" +
      "「ふりかえり」で曜日ごとの様子も見てみましょう。"
    ));
  } else {
    $s.append($('<div class="calm">').text("この7日間：カード " + written + " 日 ／ つらそうな日 " + hard + " 日"));
  }
}

//カレンダー
function renderCalendar() {
  const y = viewMonth.getFullYear(), m = viewMonth.getMonth();
  $("#cal-month").text(y + "年" + (m + 1) + "月");
  const $cal = $("#cal").empty();
  ["日","月","火","水","木","金","土"].forEach(function(w) { $cal.append($('<div class="wd">').text(w)); });

  const first = new Date(y, m, 1).getDay();
  const last  = new Date(y, m + 1, 0).getDate();
  const today = dayKey(new Date());
  for (let i = 0; i < first; i++) $cal.append($('<div class="day blank">'));
  for (let d = 1; d <= last; d++) {
    const key = dayKey(new Date(y, m, d));
    const c = cards[key];
    const mood = c ? moodOf(c.mood) : null;
    const $d = $('<div class="day">').attr("data-day", key);
    $d.append($('<span class="em">').text(mood ? mood.em : ""));
    $d.append($("<span>").text(d));
    $d.append($('<span class="att">').text(ATTEND_MARKS[attends[key]] || ""));   //出席の1文字
    if (key === today)  $d.addClass("today");
    if (key === selDay) $d.addClass("sel");
    if (isHard(c))      $d.addClass("hard");
    $cal.append($d);
  }
}

//日付を押す
$("#cal").on("click", ".day[data-day]", function() {
  selDay = $(this).attr("data-day");
  renderCalendar();
  renderDetail();
  renderDayMemos();
});

//えらんだ日のカード・返事・出席
function renderDetail() {
  const $d = $("#detail").empty();
  const c = cards[selDay];

  //こどものカード
  if (c) {
    const $card = cardBody(selDay, c);
    $card.append($('<div class="date" style="margin-top:6px">').text("書いた時間：" + timeLabel(c.time)));
    const $btns = $('<div class="react-btns">');
    REACTIONS.forEach(function(r) {
      const $b = $("<button>").text(r).attr("data-r", r);
      if (c.reaction === r) $b.addClass("on");
      $btns.append($b);
    });
    $card.append($('<div class="date" style="margin-top:8px">').text("へんじをする（こどもの画面にとどきます）"), $btns);
    $d.append($card);
  } else {
    $d.append($('<div class="empty">').text(dayLabel(selDay) + " のカードは まだありません"));
  }

  //出席の記録（カードがない日でも記録できる）
  const $att = $('<div class="attend-btns">');
  ATTENDS.forEach(function(a) {
    const $b = $("<button>").text(a.label).attr("data-v", a.v);
    if (attends[selDay] === a.v) $b.addClass("on");
    $att.append($b);
  });
  $d.append($('<div class="card">').append(
    $('<div class="date">').text("🔒 " + dayLabel(selDay) + " の出席（おやだけ）"),
    $att
  ));
}

//出席を記録する（もう一度押すと取り消し）
$("#detail").on("click", ".attend-btns button", function() {
  const v = $(this).attr("data-v");
  const attendRef = ref(db, "attend/" + family + "/" + child + "/" + selDay);
  if (attends[selDay] === v) {
    remove(attendRef);
  } else {
    set(attendRef, v);
  }
});

//返事をする（もう一度押すと取り消し）
$("#detail").on("click", ".react-btns button", function() {
  const r = $(this).attr("data-r");
  const now = cards[selDay] ? cards[selDay].reaction : null;
  //update は、データの一部だけを書きかえる（null を入れると消える）
  update(ref(db, "cards/" + family + "/" + child + "/" + selDay), {
    reaction: now === r ? null : r
  });
});

//えらんだ日のメモ
function renderDayMemos() {
  $("#memo-title").text("🔒 " + dayLabel(selDay) + " のおやのメモ");
  const $list = $("#day-memos").empty();
  const keys = Object.keys(notes).filter(function(k) { return notes[k].day === selDay; });
  keys.forEach(function(k) { $list.append(memoItem(k, notes[k], false)); });
}

//メモ1件の見た目（showDay = 日付も出すか）
function memoItem(key, n, showDay) {
  const $m = $('<div class="day-memo">');
  const head = (showDay ? dayLabel(n.day) + "　" : "") + (n.tag || "") + "　" + n.uname;
  $m.append($('<div class="meta">').append(
    $("<span>").text(head),
    $('<button class="del">').text("削除").attr("data-key", key)
  ));
  $m.append($('<div class="text">').text(n.text));   //.text() でタグを無効化して安全に表示
  return $m;
}

$("#n-tags").on("click", "button", function() {
  const t = $(this).attr("data-tag");
  noteTag = noteTag === t ? "" : t;
  $("#n-tags button").removeClass("on");
  if (noteTag) $(this).addClass("on");
});

//1.送信処理（えらんだ日のメモとして保存）
$("#n-send").on("click", function() {
  const text = $("#n-text").val().trim();
  if (!text) return;
  const newRef = push(ref(db, "notes/" + family + "/" + child));   //ユニークKEYを生成
  set(newRef, { uname: myName, day: selDay, tag: noteTag, text: text, time: Date.now() });
  $("#n-text").val("");
  noteTag = "";
  $("#n-tags button").removeClass("on");
});

//3.削除処理（後から追加されるボタンなので、親要素にイベントを設定）
$("#parent-view").on("click", ".day-memo .del", function() {
  if (!confirm("このメモを削除しますか？\n（記録として残しておくことも大切です）")) return;
  remove(ref(db, "notes/" + family + "/" + child + "/" + $(this).attr("data-key")));
});

//======================
// タブ2：ふりかえり
//======================

//積み上げ棒を1本作る（counts = { went: 2, absent: 1, ... }、max = 一番高い棒の数）
function makeBar(counts, max) {
  const $stack = $('<div class="bar-stack">');
  let total = 0;
  ATTENDS.forEach(function(a) {
    const n = counts[a.v] || 0;
    total += n;
    if (n > 0) {
      $stack.append($("<div>").css({
        height: (n / max * 140) + "px",
        background: ATTEND_COLORS[a.v]
      }).attr("title", a.label + " " + n + "日"));
    }
  });
  return $('<div class="bar-col">').append(
    $('<div class="total">').text(total > 0 ? total : ""),
    $stack
  );
}

//棒グラフ全体を作る（cols = [{ label, counts, notwant }]）
function makeBars(cols) {
  let max = 1;
  cols.forEach(function(c) {
    let t = 0;
    for (const k in c.counts) t += c.counts[k];
    if (t > max) max = t;
  });
  const $bars = $('<div class="bars">');
  const $labels = $('<div class="bar-labels">');
  cols.forEach(function(c) {
    $bars.append(makeBar(c.counts, max));
    $labels.append($("<div>").append(
      $("<div>").text(c.label),
      $('<div class="nw">').text(c.notwant > 0 ? "🏠×" + c.notwant : "")
    ));
  });
  return $("<div>").append($bars, $labels);
}

//曜日ごとの様子（直近4週間＝28日、月〜金）
function renderWeekChart() {
  const names = ["日","月","火","水","木","金","土"];
  const cols = [];
  for (let w = 1; w <= 5; w++) cols.push({ label: names[w], counts: {}, notwant: 0 });

  let recorded = 0;
  for (let i = 0; i < 28; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const w = d.getDay();
    if (w === 0 || w === 6) continue;   //土日はとばす
    const key = dayKey(d);
    const col = cols[w - 1];
    if (attends[key]) {
      col.counts[attends[key]] = (col.counts[attends[key]] || 0) + 1;
      recorded++;
    }
    if (cards[key] && cards[key].school === "notwant") col.notwant++;
  }
  $("#week-chart").empty().append(makeBars(cols));

  //いちばん気になる曜日を探す（休み・早退・別室・いきたくない の合計）
  let worst = null, worstScore = 0;
  cols.forEach(function(c) {
    const score = (c.counts.absent || 0) + (c.counts.early || 0) + (c.counts.room || 0) + c.notwant;
    if (score > worstScore) { worstScore = score; worst = c; }
  });
  const $in = $("#week-insight").empty();
  if (recorded === 0 && cols.every(function(c) { return c.notwant === 0; })) {
    $in.append($('<div class="insight">').text("まだ記録がありません。「きょう」のタブで出席を記録すると、ここにグラフが出ます。"));
    return;
  }
  const $box = $('<div class="insight">');
  if (worst && worstScore >= 2) {
    $box.append($("<div>").text(worst.label + "曜日に、休み・早退・別室や「いきたくない」が多いようです（" + worstScore + "回）。"));
  } else {
    $box.append($("<div>").text("曜日による大きなかたよりは、まだ見えていません。"));
  }
  $box.append($('<div class="small">').text("出席の記録：" + recorded + "日分（4週間＝20日分そろうと、傾向が見えやすくなります）"));
  $in.append($box);
}

//週ごとの推移（直近6週間、月曜はじまり）
function renderTrendChart() {
  const cols = [];
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));   //今週の月曜日
  for (let wk = 5; wk >= 0; wk--) {
    const start = new Date(monday);
    start.setDate(monday.getDate() - wk * 7);
    const col = { label: (start.getMonth() + 1) + "/" + start.getDate() + "〜", counts: {}, notwant: 0 };
    for (let i = 0; i < 7; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const key = dayKey(d);
      if (attends[key]) col.counts[attends[key]] = (col.counts[attends[key]] || 0) + 1;
      if (cards[key] && cards[key].school === "notwant") col.notwant++;
    }
    cols.push(col);
  }
  $("#trend-chart").empty().append(makeBars(cols));
}

//これまでのメモ（新しい日付が上）
function renderNoteList() {
  const $list = $("#n-list").empty();
  const keys = Object.keys(notes).sort(function(a, b) {
    return (notes[b].day + notes[b].time) > (notes[a].day + notes[a].time) ? 1 : -1;
  });
  if (keys.length === 0) {
    $list.append($('<div class="empty">').text("まだメモはありません"));
    return;
  }
  keys.forEach(function(k) { $list.append(memoItem(k, notes[k], true)); });
}
