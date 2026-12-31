#![allow(dead_code)]
//! scenarios/card-table. Variants: `headless`, `polled`, `reactive`.
#[path = "../harness.rs"]
mod harness;

const SPEC: harness::Spec = harness::Spec {
    setup: 96,
    pinned: |_, count| {
        Some(if count == 512 {
            251387.75746124974
        } else {
            8043304.785024428
        })
    },
    decimals: None,
};

#[derive(Clone, Copy, PartialEq)]
enum FrontEnd {
    Headless,
    Polled,
    Reactive,
}

impl FrontEnd {
    fn of(variant: &str) -> Self {
        match variant {
            "headless" => Self::Headless,
            "polled" => Self::Polled,
            "reactive" => Self::Reactive,
            _ => panic!("unknown variant {variant}"),
        }
    }
}

/// The side of the frame that no engine owns: which hands change this frame and where.
struct Plan {
    count: usize,
    hands: usize,
    frames: usize,
    drawn: usize,
}

impl Plan {
    fn new(count: usize) -> Self {
        Self {
            count,
            hands: count / 8,
            frames: 0,
            drawn: 0,
        }
    }

    /// Every kind of change takes other hands, spread over the table.
    fn hand_at(&self, i: usize, offset: usize) -> usize {
        (self.frames * 5 + i * 7 + offset) & (self.hands - 1)
    }

    /// The place in a hand that this frame takes its cards from.
    fn place(&self) -> usize {
        self.frames & 7
    }

    /// The place a card that is picked up is moved to.
    fn dropped(&self) -> usize {
        (self.frames + 3) & 7
    }

    /// The cost of the next card drawn.
    fn draw(&mut self) -> f64 {
        let cost = (self.drawn % 10) as f64;
        self.drawn += 1;
        cost
    }

    fn advance(&mut self) {
        self.frames = (self.frames + 1) & 0xffff;
    }
}

mod bevy {
    use crate::{FrontEnd, Plan};
    use bevy_ecs::prelude::*;
    use bevy_ecs::system::SystemState;
    use bevy_ecs::world::DeferredWorld;
    use std::f64::consts::PI;

    #[derive(Component)]
    struct Card {
        name: &'static str,
        cost: f64,
        description: &'static str,
    }
    #[derive(Component)]
    struct Position {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component)]
    struct Rotation {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component)]
    struct Scale {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component)]
    struct Velocity {
        x: f64,
        y: f64,
    }
    /// Comes and goes with the card that is picked up, so it is kept in a sparse set and a change
    /// of it moves no row.
    #[derive(Component)]
    #[component(storage = "SparseSet")]
    struct Dragging {
        offset_x: f64,
        offset_y: f64,
    }
    #[derive(Component)]
    struct Hand {
        spread: f64,
        radius: f64,
    }

    #[derive(Component)]
    #[relationship(relationship_target = Cards)]
    struct HeldBy(Entity);
    /// The cards of a hand in order. They are despawned with their hand.
    #[derive(Component)]
    #[relationship_target(relationship = HeldBy, linked_spawn)]
    struct Cards(Vec<Entity>);

    /// What the front end shows of a card, in place of its element.
    #[derive(Component, PartialEq, Debug)]
    struct CardView {
        cost: f64,
        is_dragging: bool,
        x: f64,
        y: f64,
    }
    /// What the front end shows of a hand, which is the order of its cards.
    #[derive(Component)]
    struct HandView {
        cards: Vec<Entity>,
    }
    /// The views the reactive front end has mounted.
    #[derive(Resource)]
    struct Mounted(usize);
    // Bevy has no event for a write, so the reactive front end is told of each by one of these.
    #[derive(EntityEvent)]
    struct Recosted {
        entity: Entity,
    }
    #[derive(EntityEvent)]
    struct Reordered {
        entity: Entity,
    }

    type Layout = (
        Query<'static, 'static, (&'static Hand, &'static Cards)>,
        Query<
            'static,
            'static,
            (
                &'static mut Position,
                &'static mut Rotation,
                &'static mut Velocity,
            ),
        >,
    );

    pub struct Sim {
        world: World,
        plan: Plan,
        front_end: FrontEnd,
        hands: Vec<Entity>,
        held: Vec<Entity>,
        piles: QueryState<&'static Cards>,
        played: QueryState<&'static mut Card>,
        layout: SystemState<Layout>,
        unmounted: QueryState<Entity, (With<Card>, Without<CardView>)>,
        pending: Vec<Entity>,
        costs: QueryState<(&'static mut CardView, &'static Card)>,
        dragged: QueryState<&'static mut CardView, With<Dragging>>,
        orders: QueryState<(&'static mut HandView, &'static Cards)>,
        positions: QueryState<(&'static mut CardView, &'static Position)>,
    }

    fn draw(world: &mut World, plan: &mut Plan, hand: Entity) {
        let card = world
            .spawn((
                Card {
                    name: "card",
                    cost: plan.draw(),
                    description: "A card",
                },
                Position {
                    x: 0.,
                    y: 100.,
                    z: 0.,
                },
                Rotation {
                    x: 0.,
                    y: 0.,
                    z: 0.,
                },
                Scale {
                    x: 1.,
                    y: 1.,
                    z: 1.,
                },
                Velocity { x: 0., y: 0. },
            ))
            .id();
        // The card joins the hand once it exists, as the scenario adds it to the ordered list.
        world.entity_mut(card).insert(HeldBy(hand));
    }

    fn show_cost(entity: Entity, mut world: DeferredWorld) {
        let cost = world.get::<Card>(entity).unwrap().cost;
        if let Some(mut view) = world.get_mut::<CardView>(entity) {
            view.cost = cost;
        }
    }

    fn show_order(on: On<Reordered>, mut views: Query<(&mut HandView, &Cards)>) {
        if let Ok((mut view, cards)) = views.get_mut(on.entity) {
            view.cards.clone_from(&cards.0);
        }
    }

    /// A card is mounted when it appears and followed with four observers of its own, as the
    /// scenario subscribes to it. Bevy despawns them with the card.
    fn follow_cards(world: &mut World) {
        world.insert_resource(Mounted(0));
        world.add_observer(
            |on: On<Add<Card>>,
             cards: Query<(&Card, Has<Dragging>)>,
             mut mounted: ResMut<Mounted>,
             mut commands: Commands| {
                let (card, is_dragging) = cards.get(on.entity).unwrap();
                commands
                    .entity(on.entity)
                    .insert(CardView {
                        cost: card.cost,
                        is_dragging,
                        x: 0.,
                        y: 0.,
                    })
                    .observe(|on: On<Recosted>, world: DeferredWorld| {
                        show_cost(on.entity, world);
                    })
                    .observe(|on: On<Remove<Card>>, world: DeferredWorld| {
                        show_cost(on.entity, world);
                    })
                    .observe(|on: On<Add<Dragging>>, mut world: DeferredWorld| {
                        if let Some(mut view) = world.get_mut::<CardView>(on.entity) {
                            view.is_dragging = true;
                        }
                    })
                    .observe(|on: On<Remove<Dragging>>, mut world: DeferredWorld| {
                        if let Some(mut view) = world.get_mut::<CardView>(on.entity) {
                            view.is_dragging = false;
                        }
                    });
                mounted.0 += 1;
            },
        );
        world.add_observer(|_: On<Remove<Card>>, mut mounted: ResMut<Mounted>| {
            mounted.0 -= 1;
        });
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let front_end = FrontEnd::of(variant);
            let mut world = World::new();
            let mut plan = Plan::new(count);
            if front_end == FrontEnd::Reactive {
                follow_cards(&mut world);
            }
            let hands = (0..plan.hands)
                .map(|_| {
                    let hand = world
                        .spawn(Hand {
                            spread: 60.,
                            radius: 790.,
                        })
                        .id();
                    for _ in 0..8 {
                        draw(&mut world, &mut plan, hand);
                    }
                    if front_end != FrontEnd::Headless {
                        let cards = world.get::<Cards>(hand).unwrap().0.clone();
                        world.entity_mut(hand).insert(HandView { cards });
                    }
                    if front_end == FrontEnd::Reactive {
                        world.entity_mut(hand).observe(show_order);
                    }
                    hand
                })
                .collect();
            Self {
                piles: world.query(),
                played: world.query(),
                layout: SystemState::new(&mut world),
                unmounted: world.query_filtered(),
                pending: Vec::new(),
                costs: world.query(),
                dragged: world.query_filtered(),
                orders: world.query(),
                positions: world.query(),
                world,
                plan,
                front_end,
                hands,
                held: Vec::new(),
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                hands,
                held,
                piles,
                played,
                ..
            } = self;
            let place = plan.place();
            let reactive = self.front_end == FrontEnd::Reactive;

            for card in held.drain(..) {
                if let Ok(mut card) = world.get_entity_mut(card) {
                    card.remove::<Dragging>();
                }
            }
            for i in 0..plan.count / 64 {
                let hand = hands[plan.hand_at(i, 0)];
                let card = piles.get(world, hand).unwrap().0[place];
                world.entity_mut(card).insert(Dragging {
                    offset_x: 4.,
                    offset_y: 2.,
                });
                // Places a card the hand already holds, which is how the list is put in order.
                world
                    .entity_mut(hand)
                    .insert_related::<HeldBy>(plan.dropped(), &[card]);
                if reactive {
                    world.trigger(Reordered { entity: hand });
                }
                held.push(card);
            }

            for i in 0..plan.count / 64 {
                let entity = piles.get(world, hands[plan.hand_at(i, 1)]).unwrap().0[place];
                let mut card = played.get_mut(world, entity).unwrap();
                card.cost = (card.cost + 1.) % 10.;
                if reactive {
                    world.trigger(Recosted { entity });
                }
            }
            for i in 0..plan.count / 128 {
                let hand = hands[plan.hand_at(i, 2)];
                let card = piles.get(world, hand).unwrap().0[place];
                world.despawn(card);
                if reactive {
                    world.trigger(Reordered { entity: hand });
                }
                draw(world, plan, hand);
                if reactive {
                    world.trigger(Reordered { entity: hand });
                }
            }

            let (tabled, mut moving) = self.layout.get_mut(world).unwrap();
            for (&Hand { spread, radius }, cards) in &tabled {
                for (index, &card) in cards.0.iter().enumerate() {
                    let (mut position, mut rotation, mut velocity) = moving.get_mut(card).unwrap();
                    // One borrow of each component, so its change is recorded once.
                    let (position, velocity) = (&mut *position, &mut *velocity);
                    let angle = ((index as f64 - 3.5) / 8.) * spread * (PI / 180.);
                    velocity.x = velocity.x * 0.5 + (angle * radius - position.x) * 0.125;
                    velocity.y =
                        velocity.y * 0.5 + (angle * angle * radius * 0.5 - position.y) * 0.125;
                    position.x += velocity.x;
                    position.y += velocity.y;
                    rotation.z = angle;
                }
            }

            match self.front_end {
                FrontEnd::Headless | FrontEnd::Reactive => {}
                FrontEnd::Polled => {
                    self.pending.extend(self.unmounted.iter(world));
                    for card in self.pending.drain(..) {
                        let view = CardView {
                            cost: 0.,
                            is_dragging: false,
                            x: 0.,
                            y: 0.,
                        };
                        world.entity_mut(card).insert(view);
                    }
                    for (mut view, card) in self.costs.iter_mut(world) {
                        let view = &mut *view;
                        view.cost = card.cost;
                        view.is_dragging = false;
                    }
                    for mut view in self.dragged.iter_mut(world) {
                        view.is_dragging = true;
                    }
                    for (mut view, cards) in self.orders.iter_mut(world) {
                        view.cards.clone_from(&cards.0);
                    }
                }
            }
            if self.front_end != FrontEnd::Headless {
                for (mut view, position) in self.positions.iter_mut(world) {
                    let view = &mut *view;
                    view.x = position.x;
                    view.y = position.y;
                }
            }
            plan.advance();
            world.clear_trackers();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &hand in &self.hands {
                for (i, &card) in self.world.get::<Cards>(hand).unwrap().0.iter().enumerate() {
                    let card = self.world.entity(card);
                    let position = card.get::<Position>().unwrap();
                    sum += position.x * (i + 1) as f64
                        + position.y
                        + card.get::<Card>().unwrap().cost * 3.;
                }
            }
            vec![sum]
        }

        fn check(&mut self) {
            let Self {
                world,
                plan,
                front_end,
                hands,
                ..
            } = self;
            let held = world
                .query_filtered::<(), (With<Card>, With<HeldBy>)>()
                .iter(world)
                .count();
            assert_eq!(held, plan.count);
            let views = world
                .query_filtered::<(), With<CardView>>()
                .iter(world)
                .count();
            assert_eq!(
                views,
                if *front_end == FrontEnd::Headless {
                    0
                } else {
                    plan.count
                }
            );
            if *front_end == FrontEnd::Headless {
                return;
            }
            if *front_end == FrontEnd::Reactive {
                assert_eq!(world.resource::<Mounted>().0, plan.count);
            }
            for &hand in hands.iter() {
                assert_eq!(
                    world.get::<HandView>(hand).unwrap().cards,
                    world.get::<Cards>(hand).unwrap().0
                );
            }
            let mut cards = world.query::<(&Card, &Position, Has<Dragging>, &CardView)>();
            for (card, position, is_dragging, view) in cards.iter(world) {
                assert_eq!(
                    *view,
                    CardView {
                        cost: card.cost,
                        is_dragging,
                        x: position.x,
                        y: position.y
                    }
                );
            }
        }
    }
}

mod flecs {
    use crate::harness::spawn;
    use crate::{FrontEnd, Plan};
    use flecs_ecs::prelude::*;
    use flecs_ecs::sys;
    use std::cell::Cell;
    use std::f64::consts::PI;
    use std::rc::Rc;

    #[derive(Component)]
    struct Card {
        name: &'static str,
        cost: f64,
        description: &'static str,
    }
    #[derive(Component)]
    struct Position {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component)]
    struct Rotation {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component)]
    struct Scale {
        x: f64,
        y: f64,
        z: f64,
    }
    #[derive(Component)]
    struct Velocity {
        x: f64,
        y: f64,
    }
    /// Comes and goes with the card that is picked up, so it stays out of the tables.
    #[derive(Component)]
    #[flecs(traits(DontFragment))]
    struct Dragging {
        offset_x: f64,
        offset_y: f64,
    }
    /// A hand holds its cards as its children and keeps them in order.
    #[derive(Component)]
    struct Hand {
        spread: f64,
        radius: f64,
    }
    /// Sent to a hand when its cards are put in another order, which has no event of its own.
    #[derive(Component)]
    struct Reordered;

    /// What the front end shows of a card, in place of its element.
    #[derive(Component, PartialEq, Debug)]
    struct CardView {
        cost: f64,
        is_dragging: bool,
        x: f64,
        y: f64,
    }
    /// What the front end shows of a hand, which is the order of its cards.
    #[derive(Component)]
    struct HandView {
        cards: Vec<Entity>,
    }

    type Listener = Box<dyn Fn(EntityView) + Send + Sync>;

    /// The listeners a card or a hand holds, by the change they wait for. Flecs tries every observer
    /// of a component on each of its events, also one that watches a single entity. So one observer
    /// for each kind of change calls the listeners of the entity it happened to.
    #[derive(Component)]
    struct Listeners(Box<[Vec<Listener>; 5]>);
    const RECOSTED: usize = 0;
    const CARD_GONE: usize = 1;
    const PICKED_UP: usize = 2;
    const PUT_DOWN: usize = 3;
    const REORDERED: usize = 4;

    fn call(entity: EntityView, change: usize) {
        if entity.is_alive() {
            entity.try_get::<&Listeners>(|listeners| {
                for listener in &listeners.0[change] {
                    listener(entity);
                }
            });
        }
    }

    pub struct Sim {
        plan: Plan,
        front_end: FrontEnd,
        hands: Vec<Entity>,
        held: Vec<Entity>,
        /// The cards of a hand on their way to another order, which is set as a whole.
        order: Vec<Entity>,
        /// The cards a walk found, which are changed after it.
        pending: Vec<Entity>,
        /// The views the reactive front end has mounted.
        mounted: Rc<Cell<usize>>,
        tabled: Query<&'static Hand>,
        unmounted: Query<()>,
        costs: Query<(&'static mut CardView, &'static Card)>,
        dragged: Query<&'static mut CardView>,
        orders: Query<&'static mut HandView>,
        positions: Query<(&'static mut CardView, &'static Position)>,
        world: World,
    }

    fn draw(world: &World, plan: &mut Plan, hand: Entity) {
        let card = spawn!(
            world,
            Card {
                name: "card",
                cost: plan.draw(),
                description: "A card"
            },
            Position {
                x: 0.,
                y: 100.,
                z: 0.
            },
            Rotation {
                x: 0.,
                y: 0.,
                z: 0.
            },
            Scale {
                x: 1.,
                y: 1.,
                z: 1.
            },
            Velocity { x: 0., y: 0. },
        );
        // The card joins the hand once it exists, as the scenario adds it to the ordered list.
        world.entity_from_id(card).child_of(hand);
    }

    /// The cards of a hand in order, as Flecs keeps them. The list holds until a card joins or
    /// leaves a hand. The binding has no call of its own for it.
    fn cards_of(hand: EntityView<'_>) -> &[Entity] {
        unsafe {
            let cards = sys::ecs_get_ordered_children(hand.world().world_ptr(), *hand.id());
            if cards.count == 0 {
                return &[];
            }
            std::slice::from_raw_parts(cards.ids.cast(), cards.count as usize)
        }
    }

    /// Copies the order of a hand to its view, in place of the order it showed.
    fn show_cards(hand: EntityView, view: &mut HandView) {
        view.cards.clear();
        view.cards.extend_from_slice(cards_of(hand));
    }

    /// The four listeners of a card, as the scenario subscribes to it.
    fn card_listeners() -> Listeners {
        let show_cost = |card: EntityView| {
            card.get::<(&Card, &mut CardView)>(|(card, view)| view.cost = card.cost);
        };
        let mut listeners = Listeners(Default::default());
        listeners.0[RECOSTED].push(Box::new(show_cost));
        listeners.0[CARD_GONE].push(Box::new(show_cost));
        for (change, shown) in [(PICKED_UP, true), (PUT_DOWN, false)] {
            listeners.0[change].push(Box::new(move |card| {
                card.get::<&mut CardView>(|view| view.is_dragging = shown);
            }));
        }
        listeners
    }

    /// A card is mounted when its value arrives. Its listeners go with it.
    fn follow(world: &World, mounted: &Rc<Cell<usize>>) {
        let count = mounted.clone();
        world
            .observer::<flecs::OnSet, &Card>()
            .each_entity(move |card, data| {
                if card.has(CardView::id()) {
                    call(card, RECOSTED);
                    return;
                }
                card.set(CardView {
                    cost: data.cost,
                    is_dragging: card.has(Dragging::id()),
                    x: 0.,
                    y: 0.,
                })
                .set(card_listeners());
                count.set(count.get() + 1);
            });
        let count = mounted.clone();
        world
            .observer::<flecs::OnRemove, &Card>()
            .each_entity(move |card, _| {
                call(card, CARD_GONE);
                count.set(count.get() - 1);
            });
        world
            .observer::<flecs::OnAdd, ()>()
            .with(Dragging::id())
            .each_entity(|card, _| call(card, PICKED_UP));
        world
            .observer::<flecs::OnRemove, ()>()
            .with(Dragging::id())
            .each_entity(|card, _| call(card, PUT_DOWN));
        // The list of a hand is in step by the time a card that joins or leaves is announced.
        world
            .observer::<flecs::OnAdd, ()>()
            .add_event(flecs::OnRemove)
            .with((flecs::ChildOf, flecs::Wildcard))
            .each_iter(|it, _, _| call(it.pair(0).second_id(), REORDERED));
        world
            .observer::<Reordered, ()>()
            .with(Hand::id())
            .each_entity(|hand, _| call(hand, REORDERED));
    }

    impl crate::harness::Sim for Sim {
        fn new(count: usize, variant: &str) -> Self {
            let front_end = FrontEnd::of(variant);
            let world = World::new();
            let mut plan = Plan::new(count);
            let mounted = Rc::new(Cell::new(0));
            if front_end == FrontEnd::Reactive {
                follow(&world, &mounted);
            }
            let hands = (0..plan.hands)
                .map(|_| {
                    let hand = world.entity().set(Hand {
                        spread: 60.,
                        radius: 790.,
                    });
                    hand.add(flecs::OrderedChildren);
                    for _ in 0..8 {
                        draw(&world, &mut plan, hand.id());
                    }
                    if front_end != FrontEnd::Headless {
                        hand.set(HandView {
                            cards: cards_of(hand).to_vec(),
                        });
                    }
                    if front_end == FrontEnd::Reactive {
                        let mut listeners = Listeners(Default::default());
                        listeners.0[REORDERED].push(Box::new(|hand| {
                            hand.get::<&mut HandView>(|view| show_cards(hand, view));
                        }));
                        hand.set(listeners);
                    }
                    hand.id()
                })
                .collect();
            Self {
                tabled: world.query().set_cached().build(),
                unmounted: world
                    .query()
                    .with(Card::id())
                    .without(CardView::id())
                    .set_cached()
                    .build(),
                costs: world.query().set_cached().build(),
                dragged: world.query().with(Dragging::id()).set_cached().build(),
                orders: world.query().set_cached().build(),
                positions: world.query().set_cached().build(),
                plan,
                front_end,
                hands,
                held: Vec::new(),
                order: Vec::new(),
                pending: Vec::new(),
                mounted,
                world,
            }
        }

        fn frame(&mut self) {
            let Self {
                world,
                plan,
                hands,
                held,
                order,
                pending,
                ..
            } = self;
            let place = plan.place();

            for card in held.drain(..) {
                let card = world.entity_from_id(card);
                if card.is_alive() {
                    card.remove(Dragging::id());
                }
            }
            for i in 0..plan.count / 64 {
                let hand = world.entity_from_id(hands[plan.hand_at(i, 0)]);
                let card = cards_of(hand)[place];
                world.entity_from_id(card).set(Dragging {
                    offset_x: 4.,
                    offset_y: 2.,
                });
                // Flecs takes the new order as a whole.
                order.clear();
                order.extend_from_slice(cards_of(hand));
                order.remove(place);
                order.insert(plan.dropped(), card);
                hand.set_child_order(order);
                if self.front_end == FrontEnd::Reactive {
                    world.event().add(Hand::id()).entity(hand).emit(&Reordered);
                }
                held.push(card);
            }

            for i in 0..plan.count / 64 {
                let hand = world.entity_from_id(hands[plan.hand_at(i, 1)]);
                let card = world.entity_from_id(cards_of(hand)[place]);
                card.get::<&mut Card>(|card| card.cost = (card.cost + 1.) % 10.);
                card.modified(Card::id());
            }
            for i in 0..plan.count / 128 {
                let hand = hands[plan.hand_at(i, 2)];
                world
                    .entity_from_id(cards_of(world.entity_from_id(hand))[place])
                    .destruct();
                draw(world, plan, hand);
            }

            self.tabled.each_entity(|hand, &Hand { spread, radius }| {
                for (index, &card) in cards_of(hand).iter().enumerate() {
                    let card = world.entity_from_id(card);
                    card.get::<(&mut Position, &mut Rotation, &mut Velocity)>(|moving| {
                        let (position, rotation, velocity) = moving;
                        let angle = ((index as f64 - 3.5) / 8.) * spread * (PI / 180.);
                        velocity.x = velocity.x * 0.5 + (angle * radius - position.x) * 0.125;
                        velocity.y =
                            velocity.y * 0.5 + (angle * angle * radius * 0.5 - position.y) * 0.125;
                        position.x += velocity.x;
                        position.y += velocity.y;
                        rotation.z = angle;
                    });
                }
            });

            if self.front_end == FrontEnd::Polled {
                self.unmounted
                    .each_entity(|card, _| pending.push(card.id()));
                for card in pending.drain(..) {
                    let view = CardView {
                        cost: 0.,
                        is_dragging: false,
                        x: 0.,
                        y: 0.,
                    };
                    world.entity_from_id(card).set(view);
                }
                self.costs.each(|(view, card)| {
                    view.cost = card.cost;
                    view.is_dragging = false;
                });
                self.dragged.each(|view| view.is_dragging = true);
                self.orders.each_entity(show_cards);
            }
            if self.front_end != FrontEnd::Headless {
                self.positions.each(|(view, position)| {
                    view.x = position.x;
                    view.y = position.y;
                });
            }
            plan.advance();
        }

        fn checksum(&mut self) -> Vec<f64> {
            let mut sum = 0.;
            for &hand in &self.hands {
                for (i, &card) in cards_of(self.world.entity_from_id(hand)).iter().enumerate() {
                    sum += self.world.entity_from_id(card).get::<(&Position, &Card)>(
                        |(position, card)| {
                            position.x * (i + 1) as f64 + position.y + card.cost * 3.
                        },
                    );
                }
            }
            vec![sum]
        }

        fn check(&mut self) {
            let Self {
                world,
                plan,
                front_end,
                hands,
                mounted,
                ..
            } = self;
            let held = world
                .query::<()>()
                .with(Card::id())
                .with((flecs::ChildOf, flecs::Wildcard))
                .build();
            assert_eq!(held.count() as usize, plan.count);
            let views = world.count(CardView::id()) as usize;
            assert_eq!(
                views,
                if *front_end == FrontEnd::Headless {
                    0
                } else {
                    plan.count
                }
            );
            if *front_end == FrontEnd::Headless {
                return;
            }
            if *front_end == FrontEnd::Reactive {
                assert_eq!(mounted.get(), plan.count);
            }
            for &hand in hands.iter() {
                let hand = world.entity_from_id(hand);
                hand.get::<&HandView>(|view| assert_eq!(view.cards, cards_of(hand)));
            }
            world
                .new_query::<(&Card, &Position, &CardView)>()
                .each_entity(|card, (data, position, view)| {
                    let is_dragging = card.has(Dragging::id());
                    assert_eq!(
                        *view,
                        CardView {
                            cost: data.cost,
                            is_dragging,
                            x: position.x,
                            y: position.y
                        }
                    );
                });
        }
    }
}

fn main() {
    harness::run::<bevy::Sim, flecs::Sim>(&SPEC);
}
