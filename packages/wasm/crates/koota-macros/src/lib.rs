//! Declaration macros for Koota traits and systems.
//!
//! Both macros emit a line of JSON into the `koota.schema` custom section of the module. The
//! toolchain reads that section to generate the TS side, so the compiler is the only source of
//! truth for layouts and signatures. The macros parse tokens by hand to keep the build free of
//! dependencies.

use proc_macro::{Delimiter, Group, Ident, Literal, Punct, Spacing, Span, TokenStream, TokenTree};

/// A compile error reported at the tokens that caused it, so the editor underlines them.
fn error(tokens: &[TokenTree], message: &str) -> TokenStream {
    let span = tokens.first().map_or_else(Span::call_site, TokenTree::span);
    let spanned = |mut token: TokenTree| {
        token.set_span(span);
        token
    };
    let body: TokenStream = [spanned(Literal::string(message).into())]
        .into_iter()
        .collect();
    [
        spanned(Ident::new("compile_error", span).into()),
        spanned(Punct::new('!', Spacing::Alone).into()),
        spanned(Group::new(Delimiter::Brace, body).into()),
    ]
    .into_iter()
    .collect()
}

fn is_punct(token: &TokenTree, ch: char) -> bool {
    matches!(token, TokenTree::Punct(p) if p.as_char() == ch)
}

fn is_ident(token: &TokenTree, name: &str) -> bool {
    matches!(token, TokenTree::Ident(i) if i.to_string() == name)
}

fn text(tokens: &[TokenTree]) -> String {
    tokens.iter().cloned().collect::<TokenStream>().to_string()
}

/// Splits on commas outside angle brackets. Groups already hide their own commas.
fn split_commas(tokens: &[TokenTree]) -> Vec<Vec<TokenTree>> {
    let mut parts = vec![Vec::new()];
    let mut depth = 0i32;
    let mut arrow = false;
    for token in tokens {
        if let TokenTree::Punct(p) = token {
            match p.as_char() {
                '<' => depth += 1,
                '>' if !arrow => depth -= 1,
                ',' if depth == 0 => {
                    parts.push(Vec::new());
                    continue;
                }
                _ => {}
            }
            arrow = p.as_char() == '-' && p.spacing() == Spacing::Joint;
        } else {
            arrow = false;
        }
        parts.last_mut().unwrap().push(token.clone());
    }
    if parts.last().is_some_and(Vec::is_empty) {
        parts.pop();
    }
    parts
}

/// Drops outer attributes and a visibility qualifier from the front of an item or field.
fn skip_attributes(tokens: &[TokenTree]) -> &[TokenTree] {
    let mut rest = tokens;
    loop {
        match rest {
            [hash, TokenTree::Group(_), tail @ ..] if is_punct(hash, '#') => rest = tail,
            [vis, TokenTree::Group(g), tail @ ..]
                if is_ident(vis, "pub") && g.delimiter() == Delimiter::Parenthesis =>
            {
                rest = tail
            }
            [vis, tail @ ..] if is_ident(vis, "pub") => rest = tail,
            _ => return rest,
        }
    }
}

const SCALARS: [&str; 10] = [
    "f32", "f64", "i8", "u8", "i16", "u16", "i32", "u32", "i64", "u64",
];

/// Whether a type can be the element of a column: a number or a bool.
fn is_element(name: &str) -> bool {
    name == "bool" || SCALARS.contains(&name)
}

/// Maps a field type to its column element type and tuple length. Scalars have length 0.
fn column_type(tokens: &[TokenTree]) -> Option<(String, usize)> {
    match tokens {
        [TokenTree::Ident(i)] => {
            let name = i.to_string();
            // Handles are signed in TS, so they get an element type of their own.
            if name == "Entity" {
                return Some(("entity".into(), 0));
            }
            is_element(&name).then_some((name, 0))
        }
        [TokenTree::Group(g)] if g.delimiter() == Delimiter::Bracket => {
            let inner: Vec<TokenTree> = g.stream().into_iter().collect();
            match inner.as_slice() {
                [TokenTree::Ident(i), semi, TokenTree::Literal(len)] if is_punct(semi, ';') => {
                    let name = i.to_string();
                    let len = len.to_string().parse::<usize>().ok()?;
                    (is_element(&name) && len > 0).then_some((name, len))
                }
                _ => None,
            }
        }
        _ => None,
    }
}

/// Emits a schema line whose parts are joined at compile time.
fn schema_static(parts: &[String]) -> String {
    format!(
        "const _: () = {{
            const PARTS: &[&str] = &[{}];
            #[link_section = \"koota.schema\"]
            #[used]
            static LINE: [u8; ::koota::schema::len(PARTS)] = ::koota::schema::join(PARTS);
        }};",
        parts.join(", ")
    )
}

fn literal(value: &str) -> String {
    format!("{value:?}")
}

/// Bytes one element of a column takes.
fn element_size(element: &str) -> usize {
    match element {
        "i8" | "u8" | "bool" => 1,
        "i16" | "u16" => 2,
        "f64" | "i64" | "u64" => 8,
        _ => 4,
    }
}

/// Turns a number literal into JSON: no digit separators, no type suffix, no bare trailing dot.
fn json_number(tokens: &[TokenTree]) -> Option<String> {
    let (sign, literal) = match tokens {
        [minus, TokenTree::Literal(literal)] if is_punct(minus, '-') => ("-", literal),
        [TokenTree::Literal(literal)] => ("", literal),
        _ => return None,
    };
    let mut digits = literal.to_string().replace('_', "");
    for suffix in SCALARS {
        if let Some(stripped) = digits.strip_suffix(suffix) {
            digits = stripped.to_string();
            break;
        }
    }
    if digits.ends_with('.') {
        digits.push('0');
    }
    digits.parse::<f64>().ok()?;
    Some(format!("{sign}{digits}"))
}

/// Turns the default of one element into JSON: `true` or `false` for a bool, else a number.
fn json_value(tokens: &[TokenTree], element: &str) -> Option<String> {
    if element != "bool" {
        return json_number(tokens);
    }
    match tokens {
        [value] if is_ident(value, "true") || is_ident(value, "false") => Some(value.to_string()),
        _ => None,
    }
}

/// Reads a field's `#[default(..)]` attribute. Returns the value as Rust tokens and as JSON.
fn field_default(
    field: &[TokenTree],
    element: &str,
    len: usize,
) -> Result<Option<(String, String)>, String> {
    let mut rest = field;
    while let [hash, TokenTree::Group(attribute), tail @ ..] = rest {
        if !is_punct(hash, '#') {
            break;
        }
        rest = tail;
        let inner: Vec<TokenTree> = attribute.stream().into_iter().collect();
        let [name, TokenTree::Group(value)] = inner.as_slice() else {
            continue;
        };
        if !is_ident(name, "default") {
            continue;
        }
        let value: Vec<TokenTree> = value.stream().into_iter().collect();
        let kind = if element == "bool" {
            "true or false"
        } else {
            "a number"
        };
        let invalid = || {
            format!("`{}` is not a default this field can take. Use {kind}, or a list with one value per element for an array", text(&value))
        };
        if len == 0 {
            let json = json_value(&value, element).ok_or_else(invalid)?;
            return Ok(Some((text(&value), json)));
        }
        let [TokenTree::Group(list)] = value.as_slice() else {
            return Err(invalid());
        };
        let elements: Vec<TokenTree> = list.stream().into_iter().collect();
        let values: Option<Vec<String>> = split_commas(&elements)
            .iter()
            .map(|tokens| json_value(tokens, element))
            .collect();
        return match values {
            Some(values) if values.len() == len => {
                Ok(Some((text(&value), format!("[{}]", values.join(",")))))
            }
            _ => Err(invalid()),
        };
    }
    Ok(None)
}

/// Stores a struct as one column per field in the world's memory.
#[proc_macro_derive(Trait, attributes(default))]
pub fn derive_trait(input: TokenStream) -> TokenStream {
    let tokens: Vec<TokenTree> = input.into_iter().collect();
    let item = skip_attributes(&tokens);
    let (name, body) = match item {
        [kw, TokenTree::Ident(name), rest @ ..] if is_ident(kw, "struct") => {
            (name.to_string(), rest)
        }
        _ => return error(item, "Trait can only be derived for a struct"),
    };

    let mut fields: Vec<(String, String, String, usize)> = Vec::new();
    // The value a field starts with, as Rust tokens and as JSON. Fields without one start at zero.
    let mut defaults: Vec<Option<(String, String)>> = Vec::new();
    match body {
        [semi] if is_punct(semi, ';') => {}
        [TokenTree::Group(g)] if g.delimiter() == Delimiter::Brace => {
            let inner: Vec<TokenTree> = g.stream().into_iter().collect();
            for field in split_commas(&inner) {
                let (field_name, ty) = match skip_attributes(&field) {
                    [TokenTree::Ident(i), colon, ty @ ..] if is_punct(colon, ':') => {
                        (i.to_string(), ty)
                    }
                    _ => return error(&field, "Trait fields must be named"),
                };
                let Some((element, len)) = column_type(ty) else {
                    return error(
                        ty,
                        &format!(
                            "Trait field `{field_name}` must be a number, a bool, an Entity or a fixed array of numbers or bools"
                        ),
                    );
                };
                match field_default(&field, &element, len) {
                    Ok(default) => defaults.push(default),
                    Err(message) => return error(&field, &message),
                }
                fields.push((field_name, text(ty), element, len));
            }
        }
        _ => return error(body, "Trait structs cannot be generic or tuple structs"),
    }

    let count = fields.len();
    let mut loads = String::new();
    let mut stores = String::new();
    let mut read_fields = String::new();
    let mut write_fields = String::new();
    let mut read_columns = String::new();
    let mut write_columns = String::new();
    let mut json = String::new();
    let mut initial = String::new();
    // A command carries the fields in order with no padding between them.
    let mut payload = String::new();
    let mut payload_bytes = 0;
    for (k, (field, ty, element, len)) in fields.iter().enumerate() {
        payload +=
            &format!("(out.add({payload_bytes}) as *mut {ty}).write_unaligned(self.{field});");
        payload_bytes += element_size(element) * (*len).max(1);
        loads += &format!("{field}: *(*cols.add({k}) as *const {ty}).add(offset),");
        stores += &format!("*(*cols.add({k}) as *mut {ty}).add(offset) = self.{field};");
        read_fields += &format!("pub {field}: &'a [{ty}],");
        write_fields += &format!("pub {field}: &'a mut [{ty}],");
        read_columns += &format!(
            "{field}: ::core::slice::from_raw_parts(*cols.add({k}) as *const {ty}, count),"
        );
        write_columns += &format!(
            "{field}: ::core::slice::from_raw_parts_mut(*cols.add({k}) as *mut {ty}, count),"
        );
        if k > 0 {
            json += ",";
        }
        // A raw identifier keeps its prefix in Rust and loses it in the schema.
        let schema_name = field.trim_start_matches("r#");
        json += &format!("{{\"name\":\"{schema_name}\",\"type\":\"{element}\",\"len\":{len}");
        match &defaults[k] {
            Some((tokens, value)) => {
                initial += &format!("{field}: {tokens},");
                json += &format!(",\"default\":{value}}}");
            }
            None => {
                initial += &format!("{field}: ::core::default::Default::default(),");
                json += "}";
            }
        }
    }

    let schema = schema_static(&[
        literal("{\"kind\":\"trait\",\"module\":\""),
        "module_path!()".into(),
        literal(&format!("\",\"name\":\"{name}\",\"fields\":[{json}]}}\n")),
    ]);

    format!(
        "pub struct {name}Columns<'a> {{ {read_fields} pub marker: ::core::marker::PhantomData<&'a ()> }}
        pub struct {name}ColumnsMut<'a> {{ {write_fields} pub marker: ::core::marker::PhantomData<&'a mut ()> }}
        impl ::core::clone::Clone for {name} {{
            #[inline(always)]
            fn clone(&self) -> Self {{
                *self
            }}
        }}
        impl ::core::marker::Copy for {name} {{}}
        impl ::core::default::Default for {name} {{
            #[inline]
            fn default() -> Self {{
                {name} {{ {initial} }}
            }}
        }}
        unsafe impl ::koota::Trait for {name} {{
            const NAME: &'static str = concat!(module_path!(), \"::{name}\");
            const COLUMNS: usize = {count};
            const PAYLOAD_BYTES: usize = {payload_bytes};
            type Columns<'a> = {name}Columns<'a>;
            type ColumnsMut<'a> = {name}ColumnsMut<'a>;
            #[inline(always)]
            #[allow(unused_variables)]
            unsafe fn load(cols: *const *mut u8, offset: usize) -> Self {{
                {name} {{ {loads} }}
            }}
            #[inline(always)]
            #[allow(unused_variables)]
            unsafe fn store(&self, cols: *const *mut u8, offset: usize) {{
                {stores}
            }}
            #[inline(always)]
            #[allow(unused_variables)]
            unsafe fn columns<'a>(cols: *const *mut u8, count: usize) -> Self::Columns<'a> {{
                {name}Columns {{ {read_columns} marker: ::core::marker::PhantomData }}
            }}
            #[inline(always)]
            #[allow(unused_variables)]
            unsafe fn columns_mut<'a>(cols: *const *mut u8, count: usize) -> Self::ColumnsMut<'a> {{
                {name}ColumnsMut {{ {write_columns} marker: ::core::marker::PhantomData }}
            }}
            #[inline(always)]
            #[allow(unused_variables)]
            unsafe fn write_payload(&self, out: *mut u8) {{
                {payload}
            }}
        }}
        {schema}"
    )
    .parse()
    .unwrap()
}

/// Parses `& [lifetime] [mut] Path` and returns whether it writes and the path.
fn reference(tokens: &[TokenTree]) -> Option<(bool, String)> {
    let [amp, rest @ ..] = tokens else {
        return None;
    };
    if !is_punct(amp, '&') {
        return None;
    }
    let rest = match rest {
        [tick, TokenTree::Ident(_), tail @ ..] if is_punct(tick, '\'') => tail,
        _ => rest,
    };
    match rest {
        [kw, path @ ..] if is_ident(kw, "mut") => Some((true, text(path))),
        path if !path.is_empty() => Some((false, text(path))),
        _ => None,
    }
}

/// Unwraps a parenthesized tuple into its members, or returns the single member.
fn tuple_members(tokens: &[TokenTree]) -> Vec<Vec<TokenTree>> {
    match tokens {
        [TokenTree::Group(g)] if g.delimiter() == Delimiter::Parenthesis => {
            split_commas(&g.stream().into_iter().collect::<Vec<_>>())
        }
        _ => vec![tokens.to_vec()],
    }
}

/// Returns the tokens between the angle brackets that follow a leading identifier.
fn generic_arguments(tokens: &[TokenTree]) -> Option<&[TokenTree]> {
    match tokens {
        [TokenTree::Ident(_), open, inner @ .., close]
            if is_punct(open, '<') && is_punct(close, '>') =>
        {
            Some(inner)
        }
        _ => None,
    }
}

fn trait_name(path: &str) -> String {
    format!("<{path} as ::koota::Trait>::NAME")
}

/// Builds the schema parts describing one system parameter.
fn describe_param(ty: &[TokenTree]) -> Result<Vec<String>, String> {
    if let Some((write, path)) = reference(ty) {
        let access = if write { "write" } else { "read" };
        return Ok(vec![
            literal(&format!(
                "{{\"kind\":\"resource\",\"access\":\"{access}\",\"trait\":\""
            )),
            trait_name(&path),
            literal("\"}"),
        ]);
    }
    if matches!(ty, [only] if is_ident(only, "Commands")) {
        return Ok(vec![literal("{\"kind\":\"commands\"}")]);
    }
    if matches!(ty.first(), Some(first) if is_ident(first, "Shared")) {
        let path = generic_arguments(ty).ok_or("Shared needs a type in angle brackets")?;
        return Ok(vec![
            literal("{\"kind\":\"shared\",\"name\":\""),
            format!("<{} as ::koota::Scratch>::NAME", text(path)),
            literal("\"}"),
        ]);
    }
    let lookup = matches!(ty.first(), Some(first) if is_ident(first, "Lookup"));
    if !lookup && !matches!(ty.first(), Some(first) if is_ident(first, "Query")) {
        return Err(format!(
            "unsupported system parameter `{}`. Use Query<..>, Lookup<..>, Shared<..>, &Trait, &mut Trait or Commands",
            text(ty)
        ));
    }
    let arguments =
        split_commas(generic_arguments(ty).ok_or("Query needs its terms in angle brackets")?);
    let mut parts = vec![literal("{\"kind\":\"query\",\"terms\":[")];
    for (i, term) in tuple_members(arguments.first().ok_or("Query needs at least one term")?)
        .iter()
        .enumerate()
    {
        let separator = if i > 0 { "," } else { "" };
        if matches!(term.as_slice(), [only] if is_ident(only, "Entity")) {
            parts.push(literal(&format!("{separator}{{\"access\":\"entity\"}}")));
            continue;
        }
        let (write, path) = reference(term).ok_or_else(|| {
            format!(
                "query term `{}` must be &Trait, &mut Trait or Entity",
                text(term)
            )
        })?;
        let access = if write { "write" } else { "read" };
        parts.push(literal(&format!(
            "{separator}{{\"access\":\"{access}\",\"trait\":\""
        )));
        parts.push(trait_name(&path));
        parts.push(literal("\"}"));
    }
    parts.push(literal("],\"filters\":["));
    if let Some(filters) = arguments.get(1) {
        for (i, filter) in tuple_members(filters).iter().enumerate() {
            let kind = match filter.first() {
                Some(first) if is_ident(first, "With") => "with",
                Some(first) if is_ident(first, "Not") => "not",
                _ => {
                    return Err(format!(
                        "query filter `{}` must be With<Trait> or Not<Trait>",
                        text(filter)
                    ))
                }
            };
            let path = generic_arguments(filter)
                .ok_or("a query filter needs a trait in angle brackets")?;
            let separator = if i > 0 { "," } else { "" };
            parts.push(literal(&format!(
                "{separator}{{\"kind\":\"{kind}\",\"trait\":\""
            )));
            parts.push(trait_name(&text(path)));
            parts.push(literal("\"}"));
        }
    }
    parts.push(literal(if lookup { "],\"lookup\":true}" } else { "]}" }));
    Ok(parts)
}

/// Exports a function as a system the schedule can call with its queries and resources resolved.
#[proc_macro_attribute]
pub fn system(_attribute: TokenStream, input: TokenStream) -> TokenStream {
    let tokens: Vec<TokenTree> = input.clone().into_iter().collect();
    let (name, params) = match skip_attributes(&tokens) {
        [kw, TokenTree::Ident(name), TokenTree::Group(g), ..]
            if is_ident(kw, "fn") && g.delimiter() == Delimiter::Parenthesis =>
        {
            (name.to_string(), g.stream().into_iter().collect::<Vec<_>>())
        }
        _ => {
            return error(
                &tokens,
                "#[system] expects a plain function without generics",
            )
        }
    };

    let mut schema = vec![
        literal("{\"kind\":\"system\",\"module\":\""),
        "module_path!()".into(),
        literal(&format!("\",\"name\":\"{name}\",\"params\":[")),
    ];
    let mut fetches = String::new();
    let mut arguments = String::new();
    let mut stores = String::new();
    for (i, param) in split_commas(&params).iter().enumerate() {
        // The first lone colon ends the pattern. Path separators are joint.
        let mut previous_joint = false;
        let colon = param.iter().position(|token| {
            let lone = matches!(token, TokenTree::Punct(p) if p.as_char() == ':' && p.spacing() == Spacing::Alone)
                && !previous_joint;
            previous_joint = matches!(token, TokenTree::Punct(p) if p.as_char() == ':' && p.spacing() == Spacing::Joint);
            lone
        });
        let Some(colon) = colon else {
            return error(param, "#[system] parameters need a type");
        };
        let ty = &param[colon + 1..];
        match describe_param(ty) {
            Ok(parts) => {
                if i > 0 {
                    schema.push(literal(","));
                }
                schema.extend(parts);
            }
            Err(message) => return error(ty, &message),
        }
        match reference(ty) {
            Some((write, path)) => {
                fetches +=
                    &format!("let mut __p{i} = ::koota::Resource::<{path}>::fetch(&mut __args);");
                if write {
                    arguments += &format!("&mut __p{i}.value,");
                    stores += &format!("__p{i}.store();");
                } else {
                    arguments += &format!("&__p{i}.value,");
                }
            }
            None => {
                fetches += &format!(
                    "let __p{i} = <{} as ::koota::SystemParam>::fetch(&mut __args);",
                    text(ty)
                );
                arguments += &format!("__p{i},");
            }
        }
    }
    schema.push(literal("]}\n"));

    let wrapper = format!(
        "#[doc(hidden)]
        #[allow(unused_mut, unused_variables)]
        #[export_name = concat!(\"system:\", module_path!(), \"::{name}\")]
        pub unsafe extern \"C\" fn __koota_system_{name}(mut __args: *const u32) {{
            {fetches}
            {name}({arguments});
            {stores}
        }}
        #[doc(hidden)]
        #[export_name = concat!(\"pointer:\", module_path!(), \"::{name}\")]
        pub extern \"C\" fn __koota_pointer_{name}() -> usize {{
            __koota_system_{name} as usize
        }}
        {}",
        schema_static(&schema)
    );

    let mut output = input;
    output.extend(wrapper.parse::<TokenStream>().unwrap());
    output
}

/// Marks a struct as a scratch block: world memory for a data structure that systems rebuild.
#[proc_macro_derive(Scratch)]
pub fn derive_scratch(input: TokenStream) -> TokenStream {
    let tokens: Vec<TokenTree> = input.into_iter().collect();
    let name = match skip_attributes(&tokens) {
        [kw, TokenTree::Ident(name), ..] if is_ident(kw, "struct") => name.to_string(),
        item => return error(item, "Scratch can only be derived for a struct"),
    };

    // The host asks for the size, since only the compiler knows it.
    format!(
        "unsafe impl ::koota::Scratch for {name} {{
            const NAME: &'static str = concat!(module_path!(), \"::{name}\");
        }}
        const _: () = {{
            #[export_name = concat!(\"scratch:\", module_path!(), \"::{name}\")]
            extern \"C\" fn size() -> usize {{
                ::core::mem::size_of::<{name}>()
            }}
        }};"
    )
    .parse()
    .unwrap()
}
