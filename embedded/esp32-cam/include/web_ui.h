#pragma once

static const char WEB_UI[] PROGMEM = R"HTML(<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>ESP32-CAM</title>
<style>
body{font-family:system-ui,sans-serif;font-size:12px;max-width:500px;margin:24px auto;padding:0 16px}fieldset{margin:16px 0}label{display:block;margin:4px 0}input,select,button{font:inherit;padding:3px;max-width:100%;box-sizing:border-box}input:not([type=checkbox]){width:100%}button{padding:6px;cursor:pointer;width:100%}img{display:block;max-width:100%;height:auto}output{white-space:pre-wrap}
.checkbox-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 12px}
</style>
<p id="status" role="status">Loading...</p>
<p><a id="streamLink">HTTP MJPEG</a> <button id="preview" type="button">Start preview</button></p>
<img id="video" alt="Camera preview" hidden>
<label><input id="autoApply" type="checkbox"> Auto apply camera &amp; image</label>
<form id="camera"><fieldset><legend>Camera</legend>
<label>Resolution <select name="resolution" id="resolution"></select></label>
<label>JPEG quality (4-63): <output id="qualityValue">12</output>
<input name="quality" id="quality" type="range" min="4" max="63" value="12" required></label>
<label><input name="flash" id="flash" type="checkbox"> Flash LED</label>
<label>Flash brightness: <output id="flashValue">255</output>/255
<input name="flash_brightness" id="flashBrightness" type="range" min="0" max="255" value="255"></label>
<button>Apply camera</button></fieldset></form>
<form id="image"><fieldset><legend>Image settings</legend>
<label>Brightness: <output id="brightnessValue">0</output><input name="brightness" id="brightness" type="range" min="-3" max="3" value="0"></label>
<label>Contrast: <output id="contrastValue">0</output><input name="contrast" id="contrast" type="range" min="-3" max="3" value="0"></label>
<label>Saturation: <output id="saturationValue">0</output><input name="saturation" id="saturation" type="range" min="-4" max="4" value="0"></label>
<label>Sharpness: <output id="sharpnessValue">0</output><input name="sharpness" id="sharpness" type="range" min="-3" max="3" value="0"></label>
<label>De-noise: <output id="denoiseValue">0</output><input name="denoise" id="denoise" type="range" min="0" max="8" value="0"></label>
<label>Exposure level: <output id="exposureValue">0</output><input name="exposure" id="exposure" type="range" min="-5" max="5" value="0"></label>
<label>Gain ceiling: <output id="gainceilingValue">8</output><input name="gainceiling" id="gainceiling" type="range" min="0" max="511" value="8"></label>
<label>Manual exposure (AEC off): <output id="manual_exposureValue">300</output><input name="manual_exposure" id="manual_exposure" type="range" min="0" max="1200" value="300"></label>
<label>Manual gain (AGC off): <output id="manual_gainValue">0</output><input name="manual_gain" id="manual_gain" type="range" min="0" max="64" value="0"></label>
<div class="checkbox-grid">
<label><input name="awb" id="awb" type="checkbox"> AWB enable</label>
<label><input name="advanced_awb" id="advancedAwb" type="checkbox"> Advanced AWB</label>
<label><input name="manual_awb" id="manualAwb" type="checkbox"> Manual AWB</label>
<label><input name="aec" id="aec" type="checkbox"> AEC enable</label>
<label><input name="night" id="imageNight" type="checkbox"> Night mode</label>
<label><input name="agc" id="agc" type="checkbox"> AGC</label>
<label><input name="gma" id="gma" type="checkbox"> Gamma correction</label>
<label><input name="lenc" id="lenc" type="checkbox"> Lens correction</label>
<label><input name="hmirror" id="hmirror" type="checkbox"> H-mirror</label>
<label><input name="vflip" id="vflip" type="checkbox"> V-flip</label>
<label><input name="bpc" id="bpc" type="checkbox"> Black pixel correction</label>
<label><input name="wpc" id="wpc" type="checkbox"> White pixel correction</label>
</div>
<button>Apply image settings</button></fieldset></form>
<form id="network"><fieldset><legend>Network</legend>
<label>AP SSID <input name="ap_ssid" id="ap_ssid" maxlength="32" required autocomplete="off"></label>
<label>AP password <input name="ap_password" type="password" minlength="8" maxlength="63" autocomplete="new-password"></label>
<label>Wi-Fi SSID <input name="sta_ssid" id="sta_ssid" maxlength="32" autocomplete="off"></label>
<label>Wi-Fi password <input name="sta_password" type="password" maxlength="63" autocomplete="new-password"></label>
<label><input name="sta_open" type="checkbox"> This Wi-Fi does not require a password</label>
<label>Web UI username <input name="web_username" id="web_username" maxlength="32" required autocomplete="username"></label>
<label>Web UI password <input name="web_password" type="password" maxlength="63" autocomplete="new-password"></label>
<button>Save network</button>
</fieldset></form>
<button id="reboot" type="button">Reboot system</button>
<output id="message" role="status" aria-live="polite"></output>
<script>
const $=id=>document.getElementById(id);let streaming=false,initialized=false;
const streamUrl=()=>`http://${location.hostname}:81/stream`;
$('streamLink').href=streamUrl();
$('preview').onclick=()=>{streaming=!streaming;$('video').hidden=!streaming;if(streaming)$('video').src=streamUrl();else $('video').removeAttribute('src');$('preview').textContent=streaming?'Stop preview':'Start preview';};
function updateQualityValue(){$('qualityValue').value=$('quality').value;}
function updateFlashValue(){$('flashValue').value=$('flashBrightness').value;}
$('quality').oninput=updateQualityValue;
$('flashBrightness').oninput=updateFlashValue;
const sliders=['brightness','contrast','saturation','sharpness','denoise','exposure','gainceiling','manual_exposure','manual_gain'];sliders.forEach(id=>$(id).oninput=()=>$(id+'Value').value=$(id).value);
async function fetchStatus(){try{const r=await fetch('/api/status',{cache:'no-store'});if(!r.ok)throw Error(await r.text());const s=await r.json();$('status').textContent=`AP: ${s.ap_ssid} — ${s.ap_ip} | Wi-Fi: ${s.connected?s.sta_ip:'disconnected'} | Camera: ${s.camera_ready?'ready':'error'} | PSRAM: ${s.psram?'yes':'no'}`;if(!initialized){for(const v of s.resolutions)$('resolution').add(new Option(v,v));$('resolution').value=s.resolution;$('quality').value=s.quality;updateQualityValue();$('flash').checked=s.flash;$('flashBrightness').value=s.flash_brightness;updateFlashValue();const i=s.image;$('manual_exposure').max=i.exposure_max||1200;sliders.forEach(id=>{$(id).value=i[id];$(id+'Value').value=i[id];});[['awb','awb'],['advancedAwb','advanced_awb'],['manualAwb','manual_awb'],['aec','aec'],['imageNight','night'],['agc','agc'],['gma','gma'],['lenc','lenc'],['hmirror','hmirror'],['vflip','vflip'],['bpc','bpc'],['wpc','wpc']].forEach(([id,key])=>$(id).checked=i[key]);$('ap_ssid').value=s.ap_ssid;$('sta_ssid').value=s.sta_ssid;$('web_username').value=s.web_username;initialized=true;}}catch(e){$('status').textContent='Device unavailable: '+e.message;}}
for(const id of ['camera','image','network'])$(id).onsubmit=async e=>{e.preventDefault();const form=e.target;if(form.applying){form.applyAgain=true;return;}form.applying=true;const button=form.querySelector('button');button.disabled=true;try{const data=new URLSearchParams(new FormData(e.target));if(id==='camera'){data.set('flash',String(Number($('flash').checked)));data.set('flash_brightness',$('flashBrightness').value);}if(id==='image')e.target.querySelectorAll('input[type=checkbox]').forEach(input=>data.set(input.name,String(Number(input.checked))));const r=await fetch('/api/'+id,{method:'POST',body:data});const text=await r.text();if(!r.ok)throw Error(text);$('message').textContent=text;if(id==='network'){e.target.querySelectorAll('input[type=password]').forEach(x=>x.value='');e.target.elements.sta_open.checked=false;}await refresh();}catch(e){$('message').textContent=e.message;}finally{button.disabled=false;form.applying=false;if(form.applyAgain){form.applyAgain=false;form.requestSubmit();}}};
for(const id of ['camera','image'])$(id).onchange=()=>{if(initialized&&$('autoApply').checked)$(id).requestSubmit();};
$('reboot').onclick=async()=>{if(!confirm('Reboot system?'))return;const button=$('reboot');button.disabled=true;try{const r=await fetch('/api/reboot',{method:'POST'});const text=await r.text();if(!r.ok)throw Error(text);$('message').textContent=text;}catch(e){$('message').textContent=e.message;}finally{button.disabled=false;}};
let refreshTimer,refreshPending;
function refresh(){if(refreshPending)return refreshPending;clearTimeout(refreshTimer);refreshPending=fetchStatus().finally(()=>{refreshPending=null;refreshTimer=setTimeout(refresh,4000);});return refreshPending;}
refresh();
</script></html>)HTML";
