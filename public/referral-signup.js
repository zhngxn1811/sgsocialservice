const signup = document.querySelector("#referral-signup");
const signupStatus = document.querySelector("#referral-status");
const download = document.querySelector("#referral-download");
const submit = signup.querySelector("button[type=submit]");

signup.addEventListener("submit", async event => {
  event.preventDefault();
  submit.disabled = true;
  delete signupStatus.dataset.error;
  signupStatus.textContent = "Saving your signup…";
  try {
    const response = await fetch(signup.action, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams(new FormData(signup)),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.url) throw new Error(data.error || (response.status === 429 ? "Too many attempts. Please wait a minute and try again." : "Couldn’t save your signup. Please try again."));
    download.href = data.url;
    download.hidden = false;
    signup.reset();
    signup.hidden = true;
    signupStatus.textContent = "Your cheat sheet is ready.";
    download.focus();
  } catch (error) {
    signupStatus.dataset.error = "";
    signupStatus.textContent = error instanceof TypeError ? "Couldn’t connect. Check your connection and try again." : error.message;
  } finally {
    submit.disabled = false;
  }
});
