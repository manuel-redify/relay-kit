const requirements = [
  'REQ-PKG-001..013','REQ-FMT-001..007','REQ-CFG-001..004','REQ-ALG-001..030',
  'REQ-ALG-060..073','REQ-ALG-120..123','REQ-CLI-001..008','REQ-VAL-001..006',
  'REQ-SEC-003..004','REQ-ERR-001..005','S-01','S-02','S-03','S-23'
];
const mapRequirements = [
  'REQ-MAP-001..004','REQ-MAP-010..014','REQ-MAP-020..028','REQ-MAP-030..032',
  'REQ-MAP-040..047','REQ-CLI-009','REQ-NFR-002','S-25'
];
const planRequirements = [
  'REQ-PLN-001..004','REQ-PLN-010..012','REQ-PLN-020..022','REQ-ALG-080..083','S-24'
];
const runRequirements = [
  'REQ-RUN-001..005','REQ-RUN-010..012','REQ-RUN-020','REQ-RUN-030..034','REQ-RUN-040..046',
  'REQ-GIT-001..003','REQ-GIT-010..011','REQ-GIT-020..021','REQ-GIT-030..031','REQ-GIT-040',
  'REQ-GAT-001..003','REQ-ALG-060..063','REQ-ALG-090..091','REQ-ALG-094..095',
  'REQ-STS-010..013','REQ-NTF-005..007','REQ-ERR-002..003',
  'S-04','S-05','S-06','S-07','S-08','S-09','S-10','S-11'
];
const reviewRequirements = [
  'REQ-REV-001..002','REQ-REV-010..013','REQ-REV-020..031',
  'REQ-ALG-040..043','REQ-ALG-050..057','REQ-ALG-100..102','REQ-ALG-110..111',
  'REQ-FMT-020..022','S-12','S-13','S-14','S-15','S-16','S-17'
];
const closeRequirements = [
  'REQ-CLS-001..083','REQ-CPR-001..003','REQ-CLI-006','REQ-CLI-009',
  'S-18','S-19','S-20','S-21'
];
const statsRequirements = [
  'REQ-STS-001','REQ-STS-010..013','REQ-STS-020..022','REQ-STS-030..031',
  'REQ-STS-040..043','REQ-APP-006','REQ-RUN-045','S-22'
];
console.log(requirements.map(x=>`${x} -> test/core.test.mjs`).join('\n'));
console.log(mapRequirements.map(x=>`${x} -> test/m2-map.test.mjs`).join('\n'));
console.log(planRequirements.map(x=>`${x} -> test/m3-plan.test.mjs`).join('\n'));
console.log(runRequirements.map(x=>`${x} -> test/m4-run.test.mjs`).join('\n'));
console.log(reviewRequirements.map(x=>`${x} -> test/m5-review.test.mjs`).join('\n'));
console.log(closeRequirements.map(x=>`${x} -> test/m6-close.test.mjs`).join('\n'));
console.log(statsRequirements.map(x=>`${x} -> test/m7-stats.test.mjs`).join('\n'));
