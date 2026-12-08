
(function(){
"use strict";
if(window.MerrytaskActivationV1)return;

const root=document.getElementById("merrytask-activation");
if(!root)return;

const API="https://merytsk-faith.vercel.app",
ACCOUNT_KEY="merrytask_demo_account_v1",
ACTIVATION_PREFIX="merrytask_activation_v1_",
REGISTRATION_KEY="merrytask_pending_registration_v1",
SESSION_KEY="merrytask_session_token_v1",
ACTIVE_PACKAGE_KEY="merrytask_active_package_v1",
dashboard=document.getElementById("merrytask-dashboard"),
packageStage=root.querySelector(".mta-package-stage"),
paymentStage=root.querySelector(".mta-payment-stage");

const PACKAGES=[
{id:"creator",name:"Creator",subtitle:"Premium Package",price:20500,badge:"TOP PACKAGE",benefits:["Instant Withdrawal","Daily Earnings 14,000","3Million Reward Box","Weekly Bonus ₦50,000"]},
{id:"master",name:"Master",subtitle:"Advanced Package",price:15500,badge:"POPULAR",benefits:["Instant Withdrawal","Daily Earnings 9,000","1Million Reward Box","Weekly Bonus ₦30,000"]},
{id:"director",name:"Director",subtitle:"Professional Package",price:10500,badge:"",benefits:["Daily Earnings 4,000","600k Reward Box","Weekly Bonus ₦10,000"]},
{id:"novice",name:"Novice",subtitle:"Starter Package",price:5500,badge:"",benefits:["Daily Earnings 1,900","No Reward Box","Weekly Bonus ₦3,000"]},
{id:"trial",name:"Trial",subtitle:"Entry Package",price:3500,badge:"",benefits:["Daily Earnings 900","No Reward Box","You can Upgrade","No Weekly Bonus"]}
];

let selectedPackage=null,
pending=false,
creatingPayment=false,
verifying=false,
pollTimer=null,
feesLoaded=false,
backendCheckPromise=null,
lastBackendCheck=0,
activePaymentMethod=null;

function readJSON(k){
try{
const v=JSON.parse(localStorage.getItem(k)||"{}");
return v&&typeof v==="object"?v:{};
}catch(_){
return {};
}
}

function getAccount(){return readJSON(ACCOUNT_KEY)}
function getRegistration(){return readJSON(REGISTRATION_KEY)}
function getEmail(){return String(getAccount().email||"").trim().toLowerCase()}

function getToken(){
const raw=localStorage.getItem(SESSION_KEY)||"";
if(!raw)return "";
try{
const p=JSON.parse(raw);
if(typeof p==="string")return p;
if(p&&typeof p.token==="string")return p.token;
}catch(_){}
return raw.trim();
}

function activationKey(){
const id=getEmail().replace(/[^a-z0-9]/g,"_");
return id?ACTIVATION_PREFIX+id:"";
}

function getActivation(){
const k=activationKey();
return k?readJSON(k):{};
}

function saveActivation(s){
const k=activationKey();
if(!k)return false;
try{
localStorage.setItem(k,JSON.stringify(s));
return true;
}catch(e){
console.error("Merrytask activation storage error:",e);
return false;
}
}

function money(v){
return "₦"+Number(v).toLocaleString("en-NG");
}

function getPackage(id){
return PACKAGES.find(x=>x.id===String(id||"").toLowerCase());
}

function setMessage(v){
const e=root.querySelector("#mta-wait-message");
if(e)e.textContent=v||"";
}

function setButton(t,d){
const b=root.querySelector("#mta-paid-btn");
if(b){
b.textContent=t;
b.disabled=!!d;
}
}

function getPaymentMethodLabel(method){
if(method==="dynamic_paga")return "Dynamic Paga";
if(method==="checkout")return "Movantra Checkout";
if(method==="dynamicPaga")return "Dynamic Paga";
if(method==="movantraCheckout")return "Movantra Checkout";
return "Payment Provider";
}

function getPaymentMethodFromSettings(settings){
const methods=settings&&settings.paymentMethods||{};

const enabled=[
"dynamicPaga",
"virtualPaga",
"dynamicPalmpay",
"movantraCheckout"
].filter(key=>methods[key]===true);

return enabled.length===1?enabled[0]:null;
}

function stopPolling(){
if(pollTimer){
clearInterval(pollTimer);
pollTimer=null;
}
}

/* LOAD ADMIN SETTINGS AND ACTIVATION FEES */

async function loadActivationFees(){
try{
const r=await fetch(API+"/api/admin-settings",{
method:"GET",
headers:{"Accept":"application/json"},
cache:"no-store"
});

const data=await r.json().catch(()=>({}));

if(!r.ok||!data.success){
throw new Error(data.message||"Unable to load activation settings.");
}

const settings=data.settings||{};
const fees=settings.activationFees;

activePaymentMethod=getPaymentMethodFromSettings(settings);

if(!fees||typeof fees!=="object"){
throw new Error("Activation fee settings are missing.");
}

let updated=0;

PACKAGES.forEach(x=>{
const n=Number(fees[x.id]);

if(Number.isFinite(n)&&n>0){
x.price=n;
updated++;
}
});

if(!updated){
throw new Error("No valid activation fees were returned.");
}

feesLoaded=true;
renderPackages();

if(selectedPackage&&!getActivation().payment){
selectedPackage=getPackage(selectedPackage.id);
}

return true;

}catch(e){
console.error("Merrytask activation settings error:",e);
feesLoaded=false;
return false;
}
}

/* PACKAGE SYNCHRONIZATION */

function syncEarnPackage(s){
const id=String(s&&s.packageId||"").toLowerCase().trim();

if(!["creator","master","director","novice","trial"].includes(id)){
localStorage.removeItem(ACTIVE_PACKAGE_KEY);
return;
}

localStorage.setItem(ACTIVE_PACKAGE_KEY,id);

window.dispatchEvent(new CustomEvent("merrytask:package-updated",{
detail:{
packageId:id,
packageName:s.packageName||getPackage(id)?.name||id
}
}));
}

function syncTheme(){
const dark=(dashboard&&dashboard.classList.contains("ld-dark"))||
document.documentElement.getAttribute("data-merrytask-theme")==="dark";

root.classList.toggle("mta-dark",dark);
}

window.addEventListener("liora:theme-changed",syncTheme);
window.addEventListener("merrytask:theme-changed",syncTheme);

/* PACKAGE DISPLAY */

function renderPackages(){
const c=root.querySelector("#mta-packages");
if(!c)return;

c.innerHTML=PACKAGES.map(x=>`
<article class="mta-package">
<div class="mta-package-header">
<div><h2>${x.name}</h2><span class="mta-package-subtitle">${x.subtitle}</span></div>
${x.badge?`<span class="mta-package-badge">${x.badge}</span>`:""}
</div>
<div class="mta-package-divider"></div>
<div class="mta-package-price"><small>₦</small>${x.price.toLocaleString("en-NG")}</div>
<ul class="mta-benefits">
${x.benefits.map(b=>`<li><span class="mta-benefit-check">✓</span><span>${b}</span></li>`).join("")}
</ul>
<button type="button" class="mta-choose-btn" data-package="${x.id}">CHOOSE PACKAGE</button>
</article>`).join("");
}

/* PAYMENT DISPLAY */

function showPayment(item){
if(!item)return;

selectedPackage=item;

const s=getActivation(),
p=s.payment||{},
amount=Number(s.amount||p.amount||item.price),
method=p.payment_method||s.paymentMethod||activePaymentMethod;

packageStage.hidden=true;
paymentStage.hidden=false;

root.querySelector("#mta-selected-name").textContent=item.name;
root.querySelector("#mta-selected-amount").textContent=money(amount);
root.querySelector("#mta-transfer-amount").textContent=money(amount);
root.querySelector("#mta-account-number").textContent=p.account_number||"Generating...";
root.querySelector("#mta-account-name").textContent=p.account_name||"Please wait...";
root.querySelector("#mta-bank-name").textContent=
p.bank_name||getPaymentMethodLabel(method);

root.querySelector("#mta-payment-status").textContent=
pending?"AWAITING VERIFICATION":"AWAITING PAYMENT";

setButton("I HAVE MADE PAYMENT",creatingPayment||!p.paymentId);

setMessage(
!p.paymentId&&!creatingPayment
?"Payment details are not available. Please select your package again."
:pending
?"After making your transfer, tap the button below to verify your payment."
:"Transfer the exact amount to the account details displayed above."
);

root.querySelector(".mta-shell").scrollTop=0;
}

function showPackages(){
selectedPackage=null;
pending=false;
creatingPayment=false;
paymentStage.hidden=true;
packageStage.hidden=false;
root.querySelector(".mta-shell").scrollTop=0;
}

/* ACTIVATION GATE */

function notifyGate(locked){
window.dispatchEvent(new CustomEvent("merrytask:activation-lock",{
detail:{locked:!!locked}
}));
}

function showActivationContent(){
root.hidden=false;
syncTheme();
notifyGate(true);
}

function showNormalDashboardContent(){
root.hidden=true;
notifyGate(false);
}

/* RESTORE ACCOUNT FROM BACKEND */

function saveBackendAccount(user){
const email=String(user.email||"").trim().toLowerCase();

if(!email||email!==getEmail())return false;

const old=getAccount();

const account={
...old,
id:user.id||old.id||"",
firstName:user.firstName||old.firstName||"",
lastName:user.lastName||old.lastName||"",
fullName:user.fullName||user.name||old.fullName||"",
name:user.name||user.fullName||old.name||"",
email,
phone:user.phone||old.phone||"",
username:user.username||old.username||"",
country:user.country||old.country||"",
countryCode:user.countryCode||old.countryCode||"",
status:user.status||"",
activated:user.activated===true||user.status==="active",
packageId:user.packageId||"",
activationAmount:Number(user.activationAmount)||0,
activatedAt:user.activatedAt||null,
referredBy:user.referredBy||old.referredBy||""
};

localStorage.setItem(ACCOUNT_KEY,JSON.stringify(account));
return account;
}

async function restoreActivationFromBackend(){
if(backendCheckPromise)return backendCheckPromise;

const token=getToken(),email=getEmail();
if(!token||!email)return false;

backendCheckPromise=(async()=>{
try{
const response=await fetch(API+"/api/balances",{
method:"GET",
headers:{
"Accept":"application/json",
"Authorization":"Bearer "+token
},
cache:"no-store"
});

const data=await response.json().catch(()=>({}));

if(!response.ok||!data.success||!data.user){
if(response.status===401){
console.warn("Merrytask session is invalid or expired.");
}
return false;
}

const user=data.user;

if(String(user.email||"").trim().toLowerCase()!==email){
console.error("Merrytask account email mismatch.");
return false;
}

const account=saveBackendAccount(user);
if(!account)return false;

const activated=user.activated===true||user.status==="active";

if(activated){
const packageId=String(user.packageId||"").toLowerCase();
const item=getPackage(packageId);
const current=getActivation();

const restored={
...current,
activated:true,
status:"activated",
packageId,
packageName:item?item.name:(current.packageName||packageId),
amount:Number(user.activationAmount)||Number(current.amount)||0,
activatedAt:user.activatedAt||current.activatedAt||new Date().toISOString()
};

saveActivation(restored);
syncEarnPackage(restored);

if(item)selectedPackage=item;

pending=false;
stopPolling();

showNormalDashboardContent();

window.dispatchEvent(new CustomEvent("merrytask:activation-restored",{
detail:{
email,
packageId,
packageName:restored.packageName,
activatedAt:restored.activatedAt
}
}));

window.dispatchEvent(new CustomEvent("merrytask:account-updated",{
detail:account
}));

return true;
}

const previous=getActivation();

if(previous.activated===true){
previous.activated=false;
saveActivation(previous);
}

localStorage.removeItem(ACTIVE_PACKAGE_KEY);
return false;

}catch(error){
console.error("Merrytask backend activation restore error:",error);
return false;

}finally{
backendCheckPromise=null;
lastBackendCheck=Date.now();
}
})();

return backendCheckPromise;
}

/* REFRESH ACTIVATION GATE */

async function refreshGate(){
const email=getEmail();

if(!email){
root.hidden=true;
selectedPackage=null;
pending=false;
localStorage.removeItem(ACTIVE_PACKAGE_KEY);
notifyGate(false);
return;
}

const token=getToken();

if(token){
const restored=await restoreActivationFromBackend();
if(restored)return;

const account=getAccount();
const accountStatus=String(account.status||"").toLowerCase().trim();

const accountActivated=
account.activated===true||
accountStatus==="active"||
accountStatus==="activated";

if(accountActivated){
const packageId=String(account.packageId||"").toLowerCase();
const item=getPackage(packageId);
const current=getActivation();

const restoredActivation={
...current,
activated:true,
status:"activated",
packageId,
packageName:item?item.name:(current.packageName||packageId),
amount:Number(account.activationAmount)||Number(current.amount)||0,
activatedAt:account.activatedAt||current.activatedAt||new Date().toISOString()
};

saveActivation(restoredActivation);
syncEarnPackage(restoredActivation);

if(item)selectedPackage=item;

pending=false;
stopPolling();

showNormalDashboardContent();

window.dispatchEvent(new CustomEvent("merrytask:activation-restored",{
detail:{
email,
packageId,
packageName:restoredActivation.packageName,
activatedAt:restoredActivation.activatedAt
}
}));

return;
}
}

const s=getActivation();

if(s.activated===true){
syncEarnPackage(s);
showNormalDashboardContent();
return;
}

localStorage.removeItem(ACTIVE_PACKAGE_KEY);
showActivationContent();

if(s.packageId){
const item=getPackage(s.packageId);
if(item)showPayment(item);
else showPackages();
}else{
showPackages();
}
}

/* CREATE PAYMENT */

async function createPayment(item){
if(creatingPayment)return;

if(!feesLoaded){
setMessage("Loading the latest package prices...");
await loadActivationFees();

item=getPackage(item.id);

if(!feesLoaded||!item){
setMessage("Unable to load the latest activation settings. Please try again.");
return;
}
}

if(!activePaymentMethod){
setMessage("No payment method is currently enabled. Please contact support.");
return;
}

if(!["dynamicPaga","movantraCheckout"].includes(activePaymentMethod)){
setMessage("The selected payment method is not available yet. Please contact support.");
return;
}

const reg=getRegistration();

if(
!reg.registrationId||
!reg.registrationToken||
String(reg.email||"").trim().toLowerCase()!==getEmail()
){
setMessage("Your registration session is missing. Please register again.");
return;
}

creatingPayment=true;
selectedPackage=item;
packageStage.hidden=true;
paymentStage.hidden=false;

root.querySelector("#mta-selected-name").textContent=item.name;
root.querySelector("#mta-selected-amount").textContent=money(item.price);
root.querySelector("#mta-transfer-amount").textContent=money(item.price);
root.querySelector("#mta-account-number").textContent="Generating...";
root.querySelector("#mta-account-name").textContent="Please wait...";
root.querySelector("#mta-bank-name").textContent=
getPaymentMethodLabel(activePaymentMethod);

root.querySelector("#mta-payment-status").textContent="GENERATING PAYMENT";

setButton("PLEASE WAIT...",true);
setMessage("Generating your dedicated payment account...");

try{
const r=await fetch(API+"/api/create-account",{
method:"POST",
headers:{"Content-Type":"application/json"},
body:JSON.stringify({
registrationId:reg.registrationId,
registrationToken:reg.registrationToken,
packageId:item.id
})
});

const data=await r.json().catch(()=>({}));

if(!r.ok||!data.success){
throw new Error(data.message||"Unable to generate payment details.");
}

const amount=Number(data.amount);

if(!Number.isFinite(amount)||amount<=0){
throw new Error("The backend returned an invalid activation amount.");
}

item.price=amount;

const s=getActivation();

s.packageId=item.id;
s.packageName=item.name;
s.amount=amount;
s.status="pending";
s.paymentMethod=data.payment_method||activePaymentMethod;

s.payment={
paymentId:data.paymentId,
statusToken:data.statusToken,
reference:data.reference,
amount,
account_number:data.account_number,
account_name:data.account_name,
bank_name:data.bank_name,
expires_at:data.expires_at,
payment_method:data.payment_method||activePaymentMethod
};

if(!saveActivation(s)){
throw new Error("Unable to save payment details. Please try again.");
}

pending=false;
creatingPayment=false;
showPayment(item);

}catch(e){
console.error("Merrytask payment creation error:",e);
creatingPayment=false;
setButton("TRY AGAIN",false);
setMessage(e.message||"Unable to generate payment details.");
}
}

/* PACKAGE SELECTION */

root.addEventListener("click",e=>{
const b=e.target.closest("[data-package]");

if(!b||!root.contains(b)||!getEmail())return;

const item=getPackage(b.dataset.package);
if(!item)return;

if(getActivation().activated===true){
refreshGate();
return;
}

createPayment(item);
});

/* CHANGE PACKAGE */

root.querySelector("#mta-change-package").addEventListener("click",()=>{
const s=getActivation();

if(s.activated===true||verifying||creatingPayment)return;

stopPolling();

delete s.packageId;
delete s.packageName;
delete s.amount;
delete s.status;
delete s.payment;
delete s.paymentMethod;

saveActivation(s);
localStorage.removeItem(ACTIVE_PACKAGE_KEY);

pending=false;
showPackages();
});

/* COPY ACCOUNT OR AMOUNT */

root.addEventListener("click",async e=>{
const b=e.target.closest("[data-copy]");

if(!b||!root.contains(b))return;

const s=getActivation(),p=s.payment||{};

const value=b.dataset.copy==="account"
?p.account_number
:selectedPackage
?String(s.amount||p.amount||selectedPackage.price)
:"";

if(!value)return;

try{
await navigator.clipboard.writeText(value);

const old=b.textContent;
b.textContent="✓";

setTimeout(()=>b.textContent=old,1200);

}catch(_){
setMessage("Unable to copy automatically. Please copy manually.");
}
});

/* APPROVE ACTIVATION */

function applyApprovedPayment(detail){
detail=detail||{};

const email=getEmail(),s=getActivation();

if(!email||s.activated===true)return false;

if(String(detail.user&&detail.user.email||detail.email||"").trim().toLowerCase()!==email)return false;
if(detail.packageId&&detail.packageId!==s.packageId)return false;
if(detail.amount!==undefined&&Number(detail.amount)!==Number(s.amount))return false;

if(detail.token){
localStorage.setItem(SESSION_KEY,JSON.stringify(detail.token));
}

const user=detail.user||{},account=getAccount();

const updated={
...account,
id:user.id||account.id,
firstName:user.firstName||account.firstName,
lastName:user.lastName||account.lastName,
fullName:user.fullName||user.name||account.fullName,
name:user.name||user.fullName||account.name,
email:user.email||email,
phone:user.phone||account.phone,
username:user.username||account.username,
country:user.country||account.country,
countryCode:user.countryCode||account.countryCode,
status:user.status||"active",
activated:true,
packageId:s.packageId,
activationAmount:Number(detail.amount)||Number(s.amount)||0,
activatedAt:user.activatedAt||new Date().toISOString()
};

localStorage.setItem(ACCOUNT_KEY,JSON.stringify(updated));

s.activated=true;
s.activatedAt=updated.activatedAt;
s.status="activated";

if(!saveActivation(s))return false;

syncEarnPackage(s);
stopPolling();

pending=false;
verifying=false;
selectedPackage=null;

showNormalDashboardContent();

window.dispatchEvent(new CustomEvent("merrytask:activation-approved",{
detail:{
email,
packageId:s.packageId,
packageName:s.packageName,
amount:s.amount
}
}));

window.dispatchEvent(new CustomEvent("merrytask:account-activated",{
detail:{
email,
packageId:s.packageId,
packageName:s.packageName,
amount:s.amount
}
}));

window.dispatchEvent(new CustomEvent("merrytask:account-updated",{
detail:updated
}));

return true;
}

/* VERIFY PAYMENT */

async function verifyPayment(){
if(verifying)return;

const s=getActivation(),p=s.payment||{};

if(!p.paymentId||!p.statusToken){
setMessage("Payment verification details are missing.");
return;
}

verifying=true;
setButton("VERIFYING PAYMENT...",true);
setMessage("Checking your payment. Please wait...");

try{
const r=await fetch(API+"/api/payment-status",{
method:"POST",
headers:{"Content-Type":"application/json"},
body:JSON.stringify({
paymentId:p.paymentId,
statusToken:p.statusToken
})
});

const data=await r.json().catch(()=>({}));

if(!r.ok||data.status!==true){
throw new Error(data.message||"Payment verification failed. Try again.");
}

if(data.activated===true&&data.paymentStatus==="approved"){
verifying=false;

applyApprovedPayment({
...data,
email:data.user&&data.user.email,
packageId:s.packageId,
amount:s.amount
});

return;
}

if(["expired","superseded"].includes(data.paymentStatus)){
s.status=data.paymentStatus;
saveActivation(s);

pending=false;
verifying=false;

root.querySelector("#mta-payment-status").textContent=
data.paymentStatus.toUpperCase();

setButton("PAYMENT REQUEST ENDED",true);
setMessage(data.message||"This payment request is no longer active.");

return;
}

pending=true;

setButton("CHECK PAYMENT AGAIN",false);
root.querySelector("#mta-payment-status").textContent="AWAITING PAYMENT";

setMessage("Payment has not been confirmed yet. Once your transfer is received, check again.");

}catch(e){
console.error("Merrytask verification error:",e);
setButton("CHECK PAYMENT AGAIN",false);
setMessage(e.message||"Unable to verify payment. Please try again.");

}finally{
verifying=false;
}
}

/* PAYMENT BUTTON */

root.querySelector("#mta-paid-btn").addEventListener("click",()=>{
if(!selectedPackage||creatingPayment||verifying)return;

pending=true;
verifyPayment();
});

/* ACCOUNT AND NAVIGATION EVENTS */

[
"merrytask:dashboard-open",
"merrytask:account-updated",
"merrytask:account-created",
"merrytask:login-success",
"merrytask:signup-success",
"merrytask:login",
"merrytask:signup"
].forEach(name=>{
window.addEventListener(name,()=>refreshGate());
});

window.addEventListener("hashchange",refreshGate);
window.addEventListener("pageshow",refreshGate);
window.addEventListener("merrytask:navigate",refreshGate);
window.addEventListener("liora:navigate",refreshGate);

window.addEventListener("storage",e=>{
if(
e.key===ACCOUNT_KEY||
e.key===SESSION_KEY||
e.key===REGISTRATION_KEY||
(e.key&&e.key.startsWith(ACTIVATION_PREFIX))
){
refreshGate();
}
});

/* PUBLIC API */

window.MerrytaskActivationV1={
refresh:refreshGate,
verify:verifyPayment,
refreshFees:loadActivationFees,
isActivated:()=>getActivation().activated===true,
isLocked:()=>!!getEmail()&&getActivation().activated!==true,
getStatus:getActivation,
getPackages:()=>PACKAGES,
applyVerifiedActivation:applyApprovedPayment,
restoreFromBackend:restoreActivationFromBackend,
getPaymentMethod:()=>activePaymentMethod
};

/* INITIALIZE */

syncTheme();
renderPackages();

loadActivationFees().then(refreshGate);

})();
