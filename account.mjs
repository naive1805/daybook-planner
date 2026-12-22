// Account data lives in Postgres. Only the guest planner uses the old local storage key.
import { projectUrl, publishableKey } from "./supabase-config.mjs";

let clientPromise;
export function getClient() {
  if (!projectUrl || !publishableKey) throw new Error("Account setup is pending. You can still use the planner on this device.");
  clientPromise ??= import("./vendor/supabase.mjs")
    .then(({createClient}) => createClient(projectUrl, publishableKey, {
      auth: {flowType: "pkce", storageKey: "daybook-auth-" + new URL(projectUrl).hostname}
    })).catch(error => {clientPromise = undefined; throw error;});
  return clientPromise;
}

function check(result) {
  if (result.error) throw result.error;
  return result.data;
}

export async function openAccount(client, userId) {
  const table = () => client.from("daybook_planners");
  let revision;
  async function read() {
    const row = check(await table().select("plan,revision").eq("user_id", userId).maybeSingle());
    revision = row?.revision ?? 0;
    return row?.plan ?? null;
  }
  async function save(plan) {
    const next = revision + 1;
    const query = revision === 0
      ? table().insert({user_id: userId, plan, revision: next})
      : table().update({plan, revision: next}).eq("user_id", userId).eq("revision", revision);
    const result = await query.select("revision").maybeSingle();
    if (result.error?.code === "23505" || (!result.error && !result.data)) {
      const error = new Error("Another device saved first. The latest entries have been loaded. Review your edit and save again.");
      error.conflict = true;
      throw error;
    }
    revision = check(result).revision;
  }
  const plan = await read();
  return {read, save, plan, get empty() { return revision === 0; }};
}

export function showAccountPage(panel, client, user) {
  const signup = new URL(location.href).searchParams.get("screen") === "signup";
  const title = user ? "Your account" : signup ? "Create an account" : "Sign in";
  panel.innerHTML = `<section class="card account-card"><strong>Daybook</strong><h1>${title}</h1>
    ${user ? '<p id="account-email"></p><a class="primary" href="?account=1">Open my planner</a><button id="sign-out">Sign out on this device</button>'
      : `<p>${signup ? "Save your planner across devices." : "Open the planner saved to your email address."}</p>
         <form id="email-form" class="stack"><label class="field">Email address<input type="email" autocomplete="email" required name="email"></label>
         <button class="primary">Email me a sign-in link</button></form>
         <a href="?screen=${signup ? 'signin' : 'signup'}">${signup ? 'Already have an account? Sign in' : 'New to Daybook? Create an account'}</a>`}
    <p role="status" id="account-message"></p><a href="?guest=1">Use this device’s guest planner</a></section>`;
  const message = panel.querySelector("#account-message");
  if (user) {
    panel.querySelector("#account-email").textContent = user.email;
    panel.querySelector("#sign-out").onclick = async event => {
      const button = event.currentTarget; button.disabled = true;
      try { check(await client.auth.signOut({scope:"local"})); location.replace("?guest=1"); }
      catch { message.textContent = "Sign-out failed. Reconnect and try again."; button.disabled = false; }
    };
    return;
  }
  if (!client) {
    message.textContent = "Account setup is pending. Your guest planner is available below.";
    panel.querySelector("form button").disabled = true;
    return;
  }
  panel.querySelector("form").onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget, button = form.querySelector("button");
    button.disabled = true;
    try {
      const redirect = new URL(location.href); redirect.search = "?account=1"; redirect.hash = "";
      check(await client.auth.signInWithOtp({email:form.elements.email.value.trim(), options:{
        shouldCreateUser:signup, emailRedirectTo:redirect.href
      }}));
      message.textContent = "Check your email and open the link in this browser to continue.";
    } catch (error) {
      message.textContent = error.status === 429 ? "Please wait before requesting another link." : "We couldn’t send the link. Check the address and try again.";
    } finally { button.disabled = false; }
  };
}
