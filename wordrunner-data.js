// Targets (Dec 2026): about 25 words a minute for the short sprints, easing
// to about 19 for the hour, since drafting pace drops over a longer session.
// Changing a target never touches rescued buddies or anyone's writing.
const WR_TIERS = [
    { duration: 5,  target: 125,  label: "Quick Dash",    buddyRange: [1,  15]  },
    { duration: 10, target: 250,  label: "Short Sprint",  buddyRange: [16, 30]  },
    { duration: 15, target: 350,  label: "Steady Pace",   buddyRange: [31, 44]  },
    { duration: 20, target: 450,  label: "Power Push",    buddyRange: [45, 58]  },
    { duration: 30, target: 650,  label: "Endurance Run", buddyRange: [59, 72]  },
    { duration: 45, target: 900,  label: "Marathon Dash", buddyRange: [73, 86]  },
    { duration: 60, target: 1150, label: "Grand Sprint",  buddyRange: [87, 100] },
];

const WR_RANKS = [
    "Rookie Rescuer", "Word Warden", "Sprint Scout", "Draft Defender",
    "Scene Saver", "Chapter Champion", "Deadline Darer",
    "Marathon Marshal", "Master Rescuer"
];
