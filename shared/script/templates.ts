/** Working examples. Interactive objects arrive with one of these, and the studio offers all of them. */
export interface Template { id: string; label: string; about: string; src: string }
export const TEMPLATES: Template[] = [
  { id: "door", label: "Automatic door", about: "Swings open when someone interacts or comes near a button.", src: `# Opens when a player uses it, then closes by itself.
open_now = False

def open_door():
    global open_now
    if open_now:
        return
    open_now = True
    object.play_sound("door")
    object.set_solid(False)
    object.turn(-95, 0.6)
    wait(3)
    object.turn(95, 0.6)
    object.set_solid(True)
    open_now = False

def on_interact(player):
    open_door()

# A button anywhere on the island can open it too.
def on_message(name, data, sender):
    if name == "button":
        open_door()
` },
  { id: "button", label: "Button", about: "Sends a message that other objects can listen for.", src: `def on_interact(player):
    object.play_sound("click")
    object.play_animation("pulse")
    world.send_message("button", player.name)
` },
  { id: "elevator", label: "Lift", about: "Carries players up, waits, and comes back.", src: `HEIGHT = 6
SECONDS = 3
moving = False

def on_interact(player):
    global moving
    if moving:
        return
    moving = True
    object.play_sound("whoosh")
    object.move(0, HEIGHT, 0, SECONDS)
    wait(4)
    object.move(0, -HEIGHT, 0, SECONDS)
    moving = False
` },
  { id: "teleporter", label: "Teleporter", about: "Step on it to be moved somewhere else.", src: `# Where to send people: east, up, south.
TARGET = (0, 12, 0)

def on_player_touch(player):
    object.play_sound("whoosh")
    player.teleport(TARGET)
    player.send_message("Whoosh!")
` },
  { id: "lamp", label: "Switchable light", about: "Turns on and off, and comes on by itself at night.", src: `def on_start():
    object.set_light(world.is_night())
    world.set_timer(5, "check", True)

def on_interact(player):
    object.play_sound("click")
    object.set_light(not object.is_lit())

def on_timer(name):
    if world.is_night():
        object.set_light(True)
` },
  { id: "platform", label: "Moving platform", about: "Glides back and forth for ever.", src: `DISTANCE = 8

def on_start():
    while True:
        object.move(DISTANCE, 0, 0, 4)
        wait(1)
        object.move(-DISTANCE, 0, 0, 4)
        wait(1)
` },
  { id: "spinner", label: "Spinning decoration", about: "Turns steadily using on_update.", src: `SPEED = 45  # degrees each second
angle = 0

def on_update(dt):
    global angle
    angle = (angle + SPEED * dt) % 360
    object.set_rotation(0, angle, 0)
` },
  { id: "npc", label: "Talking helper", about: "Greets people and answers in turn.", src: `lines = [
    "Hello! I look after this island.",
    "Everything here was built by its owner.",
    "Press T to start an island of your own.",
]
next_line = {}

def on_start():
    object.set_zone(5)

def on_player_enter(player):
    object.play_animation("bounce")

def on_interact(player):
    n = next_line.get(player.name, 0)
    player.send_message(lines[n % len(lines)])
    next_line[player.name] = n + 1
    object.play_sound("pop")
` },
  { id: "sign", label: "Counting sign", about: "A sign that shows how often it was used.", src: `count = 0

def on_interact(player):
    global count
    count += 1
    object.set_text(f"{player.name} was here. {count} visits so far.")
    object.play_sound("chime")
` },
  { id: "minigame", label: "Collect the orbs", about: "A small game: gather every orb before time runs out.", src: `import random
ORBS = 6
playing = False

def on_interact(player):
    global playing
    if playing:
        return
    playing = True
    x, y, z = object.get_position()
    orbs = []
    for i in range(ORBS):
        orbs.append(world.spawn_object("light_orb", x + random.uniform(-9, 9), y + 1, z + random.uniform(-9, 9), "gold"))
    player.send_message(f"Collect {ORBS} orbs in 30 seconds!")
    left = 30
    while orbs and left > 0:
        wait(0.2)
        left -= 0.2
        for orb in list(orbs):
            if orb.distance_to(player) < 1.8:
                orb.play_sound("coin")
                orb.destroy()
                orbs.remove(orb)
    for orb in orbs:
        orb.destroy()
    if orbs:
        player.send_message(f"Time is up. {len(orbs)} left.")
    else:
        player.send_message(f"You won with {round(left)} seconds left!")
    playing = False
` },
];
export const templateSource = (id: string | undefined) => TEMPLATES.find((t) => t.id === id)?.src ?? "";
