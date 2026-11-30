const requirements = [
  'REQ-PKG-001..013','REQ-FMT-001..022','REQ-CFG-001..004','REQ-ALG-001..030',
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
console.log(requirements.map(x=>`${x} -> test/core.test.mjs`).join('\n'));
console.log(mapRequirements.map(x=>`${x} -> test/m2-map.test.mjs`).join('\n'));
console.log(planRequirements.map(x=>`${x} -> test/m3-plan.test.mjs`).join('\n'));
