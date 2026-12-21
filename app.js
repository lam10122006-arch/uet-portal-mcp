const dialog = document.querySelector("dialog");
const choices = document.querySelectorAll(".choices button");

function selectInstallMethod(cli) {
  choices[0].setAttribute("aria-pressed", String(!cli));
  choices[1].setAttribute("aria-pressed", String(cli));
  document.querySelector("#windows").hidden = cli;
  document.querySelector("#cli").hidden = !cli;
}

choices.forEach((button, i) => button.addEventListener("click", () => selectInstallMethod(i === 1)));
document.querySelectorAll("[data-install], [data-cli]").forEach(button => {
  button.addEventListener("click", event => {
    if (!dialog.showModal) return;
    event.preventDefault();
    selectInstallMethod(button.hasAttribute("data-cli"));
    dialog.showModal();
  });
});
document.querySelector("#close-install").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", event => {
  if (event.target !== dialog) return;
  const box = dialog.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
});

const conversation = document.querySelector("#conversation");
const question = conversation.querySelector(".question");
const answer = conversation.querySelector(".answer");
const rows = [...conversation.querySelectorAll("li")];
const examples = [
  [question.textContent, answer.textContent, ...rows.map(row => [row.firstChild.textContent, row.lastChild.textContent])],
  ["Ai dạy lớp Mạng máy tính?", "Lớp Mạng máy tính có 2 giảng viên.", ["Nguyễn Văn An", "Giảng viên"], ["Trần Thu Hà", "Giảng viên"]],
  ["Lab2.pdf yêu cầu làm những gì?", "Bạn cần hoàn thành hai phần chính.", ["Mô phỏng mạch bằng VHDL", "Phần 1"], ["Chạy thử trên bo ZedBoard", "Phần 2"]]
];
let current = 0;
function changeExample(step) {
  current = (current + step + examples.length) % examples.length;
  const [prompt, reply, ...items] = examples[current];
  question.textContent = prompt;
  answer.textContent = reply;
  rows.forEach((row, i) => {
    row.querySelector("b").textContent = items[i][0];
    row.querySelector("span").textContent = items[i][1];
  });
  document.querySelector("#position").textContent = (current + 1) + " / " + examples.length;
}
document.querySelector("#prev").addEventListener("click", () => changeExample(-1));
document.querySelector("#next-sample").addEventListener("click", () => changeExample(1));

let timeout;
function notify(text) {
  clearTimeout(timeout);
  document.querySelectorAll(".status").forEach(el => el.textContent = "");
  const status = document.querySelector(dialog.open ? "dialog .status" : "body > .status");
  status.textContent = text;
  timeout = setTimeout(() => status.textContent = "", 2500);
}
document.querySelectorAll("[data-copy]").forEach(button => {
  const getSource = () => button.dataset.copy ? document.querySelector(button.dataset.copy) : button.querySelector("span");
  if (!button.dataset.copy) button.setAttribute("aria-label", "Sao chép “" + getSource().textContent + "”");
  button.addEventListener("click", async () => {
    const source = getSource();
    try {
      await navigator.clipboard.writeText(source.textContent);
      notify("Đã sao chép");
    } catch {
      const range = document.createRange();
      range.selectNodeContents(source);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      notify("Hãy sao chép phần văn bản đã chọn.");
    }
  });
});
